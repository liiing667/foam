/* @unit-ready */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { URI } from '@foam/core';
import { destinationFor, lockMove, moveResource } from './move-resource';

describe('moveResource', () => {
  const makeWorkspace = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foam-move-'));
    const source = URI.file(path.join(dir, 'note.md'));
    fs.writeFileSync(source.toFsPath(), '# Note');
    const targetFolder = URI.file(path.join(dir, 'empty'));
    fs.mkdirSync(targetFolder.toFsPath());
    return { dir, source, targetFolder };
  };

  it('moves a file into the locked target folder', async () => {
    const { dir, source, targetFolder } = makeWorkspace();
    vi.spyOn(vscode.workspace, 'applyEdit').mockImplementation(async () => {
      fs.renameSync(source.toFsPath(), destinationFor(source, targetFolder).toFsPath());
      return true;
    });

    const destination = await moveResource(source, targetFolder);

    expect(destination.isEqual(destinationFor(source, targetFolder))).toBe(true);
    expect(fs.existsSync(destination.toFsPath())).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('puts the file back when the move fails after it was applied', async () => {
    const { dir, source, targetFolder } = makeWorkspace();
    vi.spyOn(vscode.workspace, 'applyEdit').mockImplementation(async () => {
      fs.renameSync(source.toFsPath(), destinationFor(source, targetFolder).toFsPath());
      return true;
    });

    await expect(
      moveResource(source, targetFolder, {
        verify: () => Promise.reject(new Error('link sync failed')),
      })
    ).rejects.toThrow('link sync failed');

    expect(fs.existsSync(source.toFsPath())).toBe(true);
    expect(
      fs.existsSync(destinationFor(source, targetFolder).toFsPath())
    ).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('does not move when cancelled before the commit', async () => {
    const { dir, source, targetFolder } = makeWorkspace();
    const token = {
      isCancellationRequested: true,
      onCancellationRequested: () => ({ dispose() {} }),
    } as unknown as vscode.CancellationToken;

    await expect(moveResource(source, targetFolder, { token })).rejects.toThrow(
      'Move cancelled'
    );
    expect(fs.existsSync(source.toFsPath())).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a second move with the same source or target locked', async () => {
    const { dir, source, targetFolder } = makeWorkspace();
    const release = lockMove(source, targetFolder);

    await expect(moveResource(source, targetFolder)).rejects.toThrow(
      'already in progress'
    );

    release();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
