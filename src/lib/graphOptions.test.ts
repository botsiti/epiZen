import { expect, it } from 'vitest';
import { DEFAULT_GRAPH_OPTIONS, readGraphViews } from './graphOptions';

it('recovers individual malformed preferences while keeping ordered groups and shared exclusions', () => {
  const first = { id:'work',query:'',color:'#809090' };
  const saved = readGraphViews({global:{nodeSize:999,centerForce:null,existingOnly:false,excludedPaths:['Private',1],
    groups:[first,{...first,color:'#000000'},{id:'bad',color:'red',query:''}]},local:{depth:2.7,query:'tag:art'}});
  expect(saved.global.nodeSize).toBe(2);
  expect(saved.global.centerForce).toBe(DEFAULT_GRAPH_OPTIONS.centerForce);
  expect(saved.global.groups).toEqual([first]);
  expect(saved.global.existingOnly).toBe(false);
  expect(saved.local).toMatchObject({depth:3,query:'tag:art',excludedPaths:['Private']});
});
