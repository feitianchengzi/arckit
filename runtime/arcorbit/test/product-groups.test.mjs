import assert from 'node:assert/strict';
import test from 'node:test';
import { groupProjects, createProductPageTabs, productStage } from '../desktop/renderer/product-workspace.mjs';

test('product groups sort both levels by pinyin and case-insensitive name without changing default order', () => {
  const projects = Object.freeze([
    { id: '5', name: 'Zulu', organization_id: 2 },
    { id: '4', name: '重庆', organization_id: '1' },
    { id: '3', name: 'alpha', raw: { organization_id: '2' } },
    { id: '2', name: '安徽', organization_id: '1' },
    { id: '1', name: 'Alpha', organization_id: '2' }
  ]);
  const groups = groupProjects(projects, [{ id: 2, name: '浙江' }, { id: 1, name: '北京' }]);
  assert.deepEqual(groups.map(([id, group]) => [id, group.name, group.projects.map(p => p.id)]),
    [['1', '北京', ['2', '4']], ['2', '浙江', ['1', '3', '5']]]);
});

test('personal products stay together and teams with identical or missing names remain distinct', () => {
  const projects = ['b', 'a', 'x', 'y', '0', ''].map((organization_id, id) => ({ id, name: String(id), organization_id }));
  const teams = [{ id: 'b', name: 'A' }, { id: 'a', name: 'A' }];
  const groups = new Map(groupProjects(projects, teams));
  assert.deepEqual([...groups.keys()].filter(id => groups.get(id).name === 'A'), ['a', 'b']);
  assert.equal(groups.size, 5);
  assert.equal(groups.get('personal').projects.length, 2);
  assert.deepEqual(groupProjects([], teams), []);
});

test('product navigation shares a single preview, including scheduled and nested routes', () => {
  const pages = createProductPageTabs();
  for (const page of ['scheduled','idea','idea-add','tasks','command','release','operations','feedback']) {
    pages.open(productStage(page));
    assert.deepEqual(pages.list(), [productStage(page)]);
  }
  pages.togglePin('feedback');
  pages.open('work');
  pages.togglePin('work');
  pages.open('scheduled');
  pages.open('feedback');
  assert.deepEqual(pages.list(), ['feedback','work','scheduled']);
  pages.togglePin('feedback');
  assert.deepEqual(pages.list(), ['work','feedback']);
  pages.close('feedback');
  assert.equal(pages.fallback(),'work');
  pages.close('work');
  assert.deepEqual(pages.list(),[]);
});
