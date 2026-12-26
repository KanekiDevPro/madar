// Offline preview. Read a maintainer-supplied snapshot, never edit GitHub.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {MADAR_VERSION} from '../src/version.js';

const labels=[
  ['bug','d73a4a','Reproducible incorrect behavior'],
  ['enhancement','a2eeef','A feature or improvement'],
  ['documentation','0075ca','Setup, reference or guide'],
  ['panel','136f63','Web panel'],
  ['telegram','0366d6','Telegram bot'],
  ['accessibility','652b91','Interaction with assistive technology'],
  ['localization','6053ac','Translation or bidirectional text'],
  ['needs-reproduction','fbca04','Needs an example with synthetic data'],
  ['release-blocker','b60205','Must be resolved before release']
].map(([name,color,description])=>({name,color,description}));

export function labelPlan(existing){
  if(existing===undefined)return {mode:'catalog',labels};
  if(!Array.isArray(existing))throw Error('Expected a complete label snapshot');
  const names=new Set();
  for(const row of existing){
    if(typeof row?.name!=='string'||!row.name.trim())throw Error('Invalid label');
    names.add(row.name.toLowerCase());
  }
  return {mode:'preview',create:labels.filter(row=>!names.has(row.name)),
    keep:labels.filter(row=>names.has(row.name)).map(row=>row.name)};
}

export function badgePreview({repository,commit,run,release}){
  const tag='v'+MADAR_VERSION;
  if(typeof repository!=='string'||!(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/).test(repository)||
     typeof commit!=='string'||!/^[a-f0-9]{40}$/.test(commit)||
     run?.repository!==repository||run?.workflow!=='ci.yml'||run?.status!=='completed'||
     run.conclusion!=='success'||run.head_sha!==commit||!Number.isSafeInteger(run.id)||run.id<=0||
     release?.repository!==repository||release?.tag_name!==tag||release?.commit!==commit||
     release.draft!==false||release.prerelease!==MADAR_VERSION.includes('-')||
     !Number.isFinite(Date.parse(release.published_at)))throw Error('Missing or inconsistent hosted evidence');
  const url='https://github.com/'+repository;
  return {
    mode:'preview',runUrl:url+'/actions/runs/'+run.id,
    ci:`[![CI](${url}/actions/workflows/ci.yml/badge.svg)](${url}/actions/workflows/ci.yml)`,
    release:`[![Release](https://img.shields.io/badge/release-${tag.replaceAll('-','--')}-126475)](${url}/releases/tag/${tag})`
  };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length>3)throw Error('Expected at most one local JSON file');
  const input=process.argv[2]?JSON.parse(await readFile(process.argv[2],'utf8')):{};
  console.log(JSON.stringify({labels:labelPlan(input.labels),badges:input.hosted?badgePreview(input.hosted):null},null,2));
}
