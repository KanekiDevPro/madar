import {test} from 'node:test';
import assert from 'node:assert/strict';
import {footprint,budgetPercent} from './overview-visuals.js';
test('unknown regions remain unplaced and co-located nodes share a marker',()=>{
 const data=footprint([{region:'fra1'},{region:'eu-central-1'},{region:'other'},{}]);
 assert.equal(data.missing,2);
 assert.equal(data.points.length,1);
 assert.equal(data.points[0].count,2);
});
test('only comparable costs and a positive budget yield a ratio',()=>{
 for(const total of [null,{value:null},{value:0,partial:true},{value:3,comparablePeriods:false},{value:-1}])assert.equal(budgetPercent(total,8),null);
 for(const limit of [0,null,-1,NaN,Infinity])assert.equal(budgetPercent({value:3},limit),null);
 assert.equal(budgetPercent({value:15},10),150);
 assert.equal(budgetPercent({value:0},10),0);
});
test('map distinguishes cities and covers secondary regional aliases',()=>{
 const regions=['us-east-1','us-iad-2','us-east-2','us-ord','us-mia','de-fra-2','fra1','ap-northeast-2','jp-osa','af-south-1','au-mel','id-cgk'];
 const result=footprint(regions.map(region=>({region})));
 assert.equal(result.missing,0);
 assert.equal(result.points.length,10);
});
