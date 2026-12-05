/* @unit-ready */
import * as vscode from 'vscode';
import {
  Folder,
  FolderTreeItem,
  FolderTreeProvider,
  pruneEmptyFolders,
} from './folder-tree-provider';

class TestProvider extends FolderTreeProvider<string, string> {
  constructor(private folders: string[][]) {
    super();
  }

  protected getFolderPaths(): string[][] {
    return this.folders;
  }

  valueToPath(value: string): string[] {
    return value.split('/');
  }

  getValues(): string[] {
    return [];
  }

  createValueTreeItem(
    value: string,
    parent: FolderTreeItem<string>,
    node: Folder<string>
  ) {
    const item = new vscode.TreeItem(value);
    (item as any).parent = parent;
    (item as any).node = node;
    return item as any;
  }
}

describe('FolderTreeProvider empty directories', () => {
  it('adds a folder path that holds no value', () => {
    const provider = new TestProvider([['empty']]);
    const tree = provider.createTree([], () => true);

    expect(tree.children.empty).toBeDefined();
    expect(tree.children.empty.directory).toBe(true);
  });

  it('adds the parents of nested empty folders', () => {
    const provider = new TestProvider([['archive', 'old']]);
    const tree = provider.createTree([], () => true);

    expect(tree.children.archive.directory).toBe(true);
    expect(tree.children.archive.children.old.directory).toBe(true);
  });

  it('keeps directory-only nodes when a filter prunes values', () => {
    const tree: Folder<string> = {
      path: [],
      children: {
        archive: {
          path: ['archive'],
          directory: true,
          children: {
            old: { path: ['archive', 'old'], directory: true, children: {} },
          },
        },
        notes: {
          path: ['notes'],
          children: {
            keep: { path: ['notes', 'keep'], value: 'keep', children: {} },
          },
        },
      },
    };

    pruneEmptyFolders(tree);

    expect(tree.children.archive).toBeDefined();
    expect(tree.children.archive.children.old).toBeDefined();
    expect(tree.children.notes).toBeDefined();
  });
});
