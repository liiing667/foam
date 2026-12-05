import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { writeFileAtomic } from './atomic-file';

describe('writeFileAtomic', () => {
  it('publishes a complete file and removes its temporary file', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'foam-atomic-'));
    try {
      const target = path.join(root, 'journal', '2026-12-03.md');
      const content = '# 2026-12-03\n\ncomplete\n';

      await writeFileAtomic(target, content);

      expect(fs.readFileSync(target, 'utf8')).toBe(content);
      const leftovers = fs
        .readdirSync(path.dirname(target))
        .filter(name => name.endsWith('.tmp') || name.startsWith('.'));
      expect(leftovers).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not leave a temp file when publication fails', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'foam-atomic-fail-'));
    try {
      const blockedParent = path.join(root, 'not-a-directory');
      fs.writeFileSync(blockedParent, 'blocker');
      const target = path.join(blockedParent, 'note.md');

      await expect(writeFileAtomic(target, 'content')).rejects.toThrow();
      expect(fs.existsSync(target)).toBe(false);
      expect(fs.readdirSync(root)).toEqual(['not-a-directory']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
