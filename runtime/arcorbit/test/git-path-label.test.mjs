import test from 'node:test';
import assert from 'node:assert/strict';
import { fitGitPath, sortGitPaths } from '../desktop/renderer/git-path-label.mjs';

test('path fitting drops deepest directories first and preserves the filename', () => {
  const measure = text => text.length;
  assert.equal(fitGitPath('root/parent/deep/file.js', 99, measure), 'root/parent/deep/file.js');
  assert.equal(fitGitPath('root/parent/deep/file.js', 21, measure), 'root/parent/…/file.js');
  assert.equal(fitGitPath('root/parent/deep/file.js', 16, measure), 'root/…/file.js');
  assert.equal(fitGitPath('root/parent/deep/file.js', 10, measure), '…/file.js');
  assert.equal(fitGitPath('root/parent/deep/file.js', 7, measure), 'file.js');
  assert.equal(fitGitPath('文件.md', 99, measure), '文件.md');
});
test('relative paths sort globally without mutating the snapshot', () => {
  const files = [{path:'z/a'}, {path:'a/z'}, {path:'a/b'}];
  assert.deepEqual(sortGitPaths(files).map(f => f.path), ['a/b','a/z','z/a']);
  assert.equal(files[0].path, 'z/a');
});
