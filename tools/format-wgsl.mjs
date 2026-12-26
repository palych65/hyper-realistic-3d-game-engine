// Lays out WGSL shaders: one statement per line, two spaces per level, long lines wrapped at their loosest operator.
//   node tools/format-wgsl.mjs src/engine/shaders/*.wgsl
import fs from 'node:fs';

const WIDTH = 112;

/** Cuts the source into comments, brackets, separators and plain text. */
function tokens(source) {
  const list = [];
  let text = '';
  const flush = () => {
    if (text.trim()) list.push({ kind: 'text', value: text.trim().replace(/\s+/g, ' ') });
    text = '';
  };
  let round = 0;
  for (let i = 0; i < source.length; i++) {
    const two = source.slice(i, i + 2);
    if (two === '//' || two === '/*') {
      const lineStart = source.lastIndexOf('\n', i - 1) + 1;
      const own = !source.slice(lineStart, i).trim();
      flush();
      const end = two === '//' ? source.indexOf('\n', i) : source.indexOf('*/', i) + 2;
      const stop = end < 0 ? source.length : end;
      list.push({ kind: 'comment', value: source.slice(i, stop).trimEnd(), own });
      i = stop - 1;
      continue;
    }
    const c = source[i];
    if (c === '(' || c === '[') round++;
    if (c === ')' || c === ']') round--;
    if (c === '\n' && source[i + 1] === '\n') {
      flush();
      list.push({ kind: 'gap' });
      continue;
    }
    if (round === 0 && (c === '{' || c === '}' || c === ';')) {
      if (c === '{') {
        text = text.trim();
        list.push({ kind: 'open', value: text.replace(/\s+/g, ' ') });
        text = '';
      } else {
        flush();
        list.push({ kind: c === '}' ? 'close' : 'end' });
      }
      continue;
    }
    text += c;
  }
  flush();
  return list;
}

/** Splits at a separator that stands outside of all brackets. */
function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ('([<'.includes(c) && (c !== '<' || /[a-z0-9]$/i.test(text.slice(0, i)))) depth += c === '<' ? 0 : 1;
    if (')]'.includes(c)) depth--;
    if (depth === 0 && text.startsWith(separator, i)) {
      parts.push(text.slice(last, i));
      last = i + separator.length;
    }
  }
  parts.push(text.slice(last));
  return parts;
}

/** Breaks a long statement at the place with the fewest open brackets, as late in the line as possible. */
function wrap(line, indent) {
  const pad = '  '.repeat(indent);
  if (pad.length + line.length <= WIDTH) return [pad + line];
  const lines = [];
  let rest = line;
  let lead = pad;
  while (lead.length + rest.length > WIDTH) {
    const room = WIDTH - lead.length;
    let depth = 0;
    let best = -1;
    let bestScore = Infinity;
    for (let i = 0; i < Math.min(rest.length, room); i++) {
      const c = rest[i];
      if (c === '(' || c === '[') depth++;
      if (c === ')' || c === ']') depth--;
      const before = rest.slice(i);
      const isBreak = i > 24 && (/^, /.test(before) || /^ (\+|-|\*|\/|\|\||&&) /.test(before));
      if (!isBreak) continue;
      const weight = /^ [*/] /.test(before) ? 0.5 : 0;
      const score = depth + weight - (i / room) * 0.9;
      if (score <= bestScore) {
        bestScore = score;
        best = /^, /.test(before) ? i + 1 : i;
      }
    }
    if (best < 0) break;
    lines.push(lead + rest.slice(0, best).trimEnd());
    rest = rest.slice(best).trimStart();
    lead = pad + '    ';
  }
  lines.push(lead + rest);
  return lines;
}

export function format(source) {
  const out = [];
  let indent = 0;
  let line = '';
  const stack = [];
  const push = (text, level = indent) => out.push(...wrap(text, level));
  const flush = () => {
    if (line) push(line);
    line = '';
  };
  for (const t of tokens(source)) {
    if (t.kind === 'gap') {
      flush();
      if (out.length && out.at(-1) !== '' && !out.at(-1).endsWith('{')) out.push('');
    } else if (t.kind === 'comment') {
      if (t.own || !out.length) {
        flush();
        push2(out, t.value, indent);
      } else if (line) {
        flush();
        push2(out, t.value, indent);
      } else {
        const joined = `${out.at(-1)}  ${t.value}`;
        if (joined.length <= WIDTH) out[out.length - 1] = joined;
        else out.splice(startOfStatement(out), 0, ...comment(t.value, indent));
      }
    } else if (t.kind === 'open') {
      const head = `${line} ${t.value}`.trim();
      line = '';
      if (/^else\b/.test(head) && out.at(-1)?.trim() === '}') out[out.length - 1] = `${out.at(-1)} ${head} {`;
      else push(head ? `${head} {` : '{');
      stack.push(/^struct\b/.test(head) ? 'struct' : 'block');
      indent++;
    } else if (t.kind === 'close') {
      flush();
      indent--;
      stack.pop();
      out.push(`${'  '.repeat(indent)}}`);
    } else if (t.kind === 'end') {
      if (!line && out.at(-1)?.trim() === '}') continue;
      line += ';';
      flush();
    } else if (stack.at(-1) === 'struct') {
      for (const field of splitTop(t.value, ',')
        .map((x) => x.trim())
        .filter(Boolean))
        push(`${field},`);
    } else {
      line = line ? `${line} ${t.value}` : t.value;
    }
  }
  flush();
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
}

function startOfStatement(out) {
  let i = out.length - 1;
  const own = (s) => s.length - s.trimStart().length;
  while (i > 0 && own(out[i - 1]) < own(out[i]) && !/[;{}]$/.test(out[i - 1])) i--;
  return i;
}

/** A comment as lines of its own, wrapped at words. */
function comment(text, indent) {
  const pad = '  '.repeat(indent);
  if (text.startsWith('/*') || pad.length + text.length <= WIDTH) return [pad + text];
  const words = text.replace(/^\/\/\s*/, '').split(' ');
  const lines = [];
  let line = `${pad}//`;
  for (const w of words) {
    if (line.length + w.length + 1 > WIDTH) {
      lines.push(line);
      line = `${pad}//`;
    }
    line += ` ${w}`;
  }
  return [...lines, line];
}
const push2 = (out, text, indent) => out.push(...comment(text, indent));

const files = process.argv.slice(2);
for (const file of files) {
  const before = fs.readFileSync(file, 'utf8');
  const after = format(before);
  if (after !== before) fs.writeFileSync(file, after);
  console.log(after === before ? 'unchanged' : 'formatted', file);
}
