import { expect, test } from 'vitest';
import { openVSCode, VSCodeWindow } from '../../../test/ui/vscode-window';

const DRAWN = { timeout: 20_000 };

const FILES: Record<string, string> = {
  'projects/alpha/meeting.md': '# Alpha Meeting\n\nThe alpha meeting note.\n',
  'projects/beta/meeting.md': '# Beta Meeting\n\nThe beta meeting note.\n',
  'index.md': '# Index\n\nSee [[meeting]] for the notes.\n',
};

/** Center coordinates of the first drawn occurrence of `text` in the editor. */
async function textCenter(vscode: VSCodeWindow, text: string) {
  return vscode.page.evaluate((needle: string) => {
    const editor = document.activeElement?.closest('[role="code"]');
    if (!editor) throw new Error('No editor has focus');
    const lines = Array.from(editor.querySelectorAll('.view-line'));
    for (const line of lines) {
      const nodes: { node: Text; start: number }[] = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let content = '';
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        nodes.push({ node, start: content.length });
        content += node.data.replace(/ /g, ' ');
      }
      const index = content.indexOf(needle);
      if (index < 0) continue;
      const at = (offset: number) => {
        const hit = [...nodes].reverse().find(n => n.start <= offset)!;
        return [hit.node, offset - hit.start] as const;
      };
      const range = document.createRange();
      range.setStart(...at(index));
      range.setEnd(...at(index + needle.length));
      const rect = range.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    return null;
  }, text);
}

async function clickLinkText(vscode: VSCodeWindow, text: string) {
  await vscode.page.locator('[role="code"]').first().click();
  const box = await textCenter(vscode, text);
  if (!box) throw new Error(`"${text}" is not drawn in the focused editor`);
  await vscode.page.mouse.click(box.x, box.y);
}

test('an ambiguous same-name link keeps all candidates, asks for a choice, and stays stable across graph reloads', async () => {
  const vscode = await openVSCode({ files: FILES });

  await vscode.openFile('index.md');
  await clickLinkText(vscode, 'meeting');
  await vscode.runCommand('Go to Definition');

  // The picker carries both same-name notes, with their folder paths.
  const betaOption = vscode.page
    .getByRole('option')
    .filter({ hasText: /projects[\\/]beta[\\/]meeting\.md/ })
    .first();
  await betaOption.waitFor({ timeout: DRAWN.timeout });
  const pickerText = await vscode.page.getByRole('listbox').first().innerText();
  expect(pickerText).toContain('Alpha Meeting');
  expect(pickerText).toContain('Beta Meeting');
  expect(pickerText).toMatch(/projects[\\/]alpha[\\/]meeting\.md/);
  expect(pickerText).toMatch(/projects[\\/]beta[\\/]meeting\.md/);

  // Choosing beta opens the beta note — the link no longer silently picks alpha.
  await betaOption.click();
  await expect
    .poll(() => vscode.editorLines(), {
      ...DRAWN,
      message: 'beta opens after the choice',
    })
    .toContain('# Beta Meeting');

  // Back on the source note, the Connections (relationship details) panel
  // shows the ambiguity node with both candidates.
  await vscode.openFile('index.md');
  await expect
    .poll(
      async () => {
        const text = await vscode.page.locator('body').innerText();
        return (
          text.includes('notes share this name') &&
          text.includes('projects/alpha/meeting.md') &&
          text.includes('projects/beta/meeting.md')
        );
      },
      {
        ...DRAWN,
        message: 'Connections lists the ambiguity and both candidates',
      }
    )
    .toBe(true);

  // The Notes list shows both same-named notes under their distinct folders.
  await expect
    .poll(
      async () => {
        const text = await vscode.page.locator('body').innerText();
        return text.includes('Alpha Meeting') && text.includes('Beta Meeting');
      },
      { ...DRAWN, message: 'the Notes list shows both duplicate notes' }
    )
    .toBe(true);

  // Open the graph and reload the window/graph twice; the candidate set and
  // the ambiguity state must survive every rebuild.
  for (let reload = 1; reload <= 2; reload++) {
    await vscode.runCommand('Foam: Show Graph');
    const graph = await vscode.webview('foam-graph');
    await graph
      .locator('svg, canvas')
      .first()
      .waitFor({ timeout: DRAWN.timeout });

    await vscode.reload();
    await vscode.runCommand('Foam: Show Graph');
    const restoredGraph = await vscode.webview('foam-graph');
    await restoredGraph
      .locator('svg, canvas')
      .first()
      .waitFor({ timeout: DRAWN.timeout });

    await vscode.openFile('index.md');
    await expect
      .poll(
        async () => {
          const text = await vscode.page.locator('body').innerText();
          return (
            text.includes('notes share this name') &&
            text.includes('projects/alpha/meeting.md') &&
            text.includes('projects/beta/meeting.md')
          );
        },
        { ...DRAWN, message: `ambiguity survives graph reload #${reload}` }
      )
      .toBe(true);
  }
});
