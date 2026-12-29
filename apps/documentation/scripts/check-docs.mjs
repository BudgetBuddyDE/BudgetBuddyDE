import {readdirSync, readFileSync, statSync} from 'node:fs';
import {join, relative} from 'node:path';

const docsDir = join(import.meta.dirname, '..', 'docs');
const errors = [];

function walk(dir) {
  const entries = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      entries.push(...walk(path));
    } else if (name.endsWith('.md') || name.endsWith('.mdx')) {
      entries.push(path);
    }
  }
  return entries;
}

function checkFile(path) {
  const text = readFileSync(path, 'utf8');
  const rel = relative(docsDir, path);
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    errors.push(`${rel}: missing frontmatter block`);
    return;
  }
  const frontmatter = match[1];
  for (const field of ['title', 'description']) {
    if (!new RegExp(`^${field}:\\s*\\S`, 'm').test(frontmatter)) {
      errors.push(`${rel}: missing frontmatter field "${field}"`);
    }
  }

  const body = text.slice(match[0].length);
  let inCodeBlock = false;
  let lastLevel = 1;
  for (const [index, line] of body.split('\n').entries()) {
    if (line.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (!heading) continue;
    const level = heading[1].length;
    const lineNumber = index + 1;
    if (level === 1) {
      errors.push(`${rel}: body must not contain an H1 heading (line ${lineNumber})`);
      continue;
    }
    if (level > lastLevel + 1) {
      errors.push(`${rel}: heading level jumps from H${lastLevel} to H${level} (line ${lineNumber})`);
    }
    lastLevel = level;
    if (/[😀-🙏🌀-🗿]/u.test(heading[2])) {
      errors.push(`${rel}: heading must not contain emojis (line ${lineNumber})`);
    }
  }

  for (const link of body.matchAll(/\]\((\/[^)#\s]+)(#[^)\s]+)?\)/g)) {
    const target = link[1];
    const candidates = [
      join(docsDir, `${target.slice(1)}.md`),
      join(docsDir, `${target.slice(1)}.mdx`),
      join(docsDir, target.slice(1), 'index.md'),
      join(docsDir, target.slice(1), 'index.mdx'),
    ];
    try {
      if (!candidates.some(candidate => statSync(candidate).isFile())) {
        errors.push(`${rel}: local link target not found: ${target}`);
      }
    } catch {
      errors.push(`${rel}: local link target not found: ${target}`);
    }
  }
}

for (const file of walk(docsDir)) {
  checkFile(file);
}

if (errors.length > 0) {
  for (const error of errors) console.error(error);
  process.exit(1);
}

console.log('Documentation checks passed.');
