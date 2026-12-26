import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {__testHooks as hooks} from '../src/worker.js';
import {context, environment, mockNetwork, request} from './helpers.mjs';

const principalSession = async (userId, env) => (await hooks.mintSession(userId, env)).token;
const pins = (env, userId, items) => env.CONTROL_PLANE.get('v2:auth-v2').data.set('bot-favorites:' + userId, items);
const list = (env, token) => worker.fetch(request('/api/favorites', null, token), env, context);

test('the panel reads only the authenticated Telegram admin’s favorites without contacting providers', async () => {
  const env = environment();
  pins(env, '123', [{providerId:'dc_one', serverId:'42', name:'stored name', alias:'مدار', incidental:'secret fixture'}]);
  pins(env, '456', [{providerId:'dc_two', serverId:'42', name:'other name'}]);
  const external = mockNetwork(() => {throw Error('Favorites must not call a provider or Telegram');});
  assert.equal((await list(env, '')).status, 401);
  assert.equal((await list(env, 'viewer')).status, 403);
  assert.equal((await list(env, 'admin')).status, 403, 'a shared static password does not identify a Telegram user');
  const first = await principalSession('123', env);
  const second = await principalSession('456', env);
  const response = await list(env, first);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual(await response.json(), {ok:true, items:[{providerId:'dc_one', serverId:'42', alias:'مدار'}]});
  assert.deepEqual(await (await list(env, second)).json(), {ok:true, items:[{providerId:'dc_two', serverId:'42', alias:null}]});
  const altered = await worker.fetch(request('/api/favorites?userId=456', null, first), env, context);
  assert.equal(altered.status, 400);
  assert.equal((await worker.fetch(request('/api/favorites', {}, first), env, context)).status, 405);
  assert.equal(external.length, 0);
});

test('the panel distinguishes unavailable favorites from a confirmed empty list', async () => {
  const env = environment(), token = await principalSession('123', env);
  const actor = env.CONTROL_PLANE.get('v2:auth-v2'), fetch = actor.fetch;
  assert.deepEqual(await (await list(env, token)).json(), {ok:true, items:[]});
  actor.fetch = (url, opts) => JSON.parse(opts.body).op === 'botfavorites'
    ? Promise.resolve(Response.json({ok:false}, {status:503})) : fetch(url, opts);
  const unavailable = await list(env, token);
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).items, undefined);
});

test('saved views round-trip the favorites filter without changing older views', async () => {
  const env = environment(), token = await principalSession('123', env);
  const read = async () => worker.fetch(request('/api/prefs', null, token), env, context);
  const initial = await (await read()).json();
  const sample = {name:'علاقه‌مندی‌ها', filter:'all', view:'cards', query:''};
  const updated = await worker.fetch(request('/api/prefs/save', {
    revision:initial.revision,
    views:JSON.stringify([{...sample,id:'view_favorites',favoriteOnly:true},{...sample,id:'view_original',name:'همه'}])
  }, token), env, context);
  assert.equal(updated.status,200);
  const data = await (await read()).json();
  assert.equal(data.prefs.views[0].favoriteOnly,true);
  assert.equal(Object.hasOwn(data.prefs.views[1],'favoriteOnly'),false);
});
