import assert from 'node:assert/strict';
import {comparable,hasObservation,normalizeResult,totals,volume} from '../intervals.mjs';
import {comparison,createStore,csv,resultStatus,summary} from '../records.mjs';

const line={
  id:'a',started:1000,place:'东门',source:'camera',mode:'line',direction:'both',gate:'band-v1',
  timer:'down',target:30,seconds:30,total:7,forward:4,backward:3,frames:110,truth:7,
  sensitivity:83,facing:'environment',aspectRatio:1.7778,modelHash:'body-a',zone:'0.05,0.75 / 0.95,0.75'
};
const area={...line,mode:'area',total:12,peak:14,current:8,average:10,truth:12};
const invalid={...area,frames:0};
const second={...area,seconds:10,peak:6,average:4};
const blank={...line,total:0,forward:0,backward:0,truth:0};
const manual={...blank,source:'manual',frames:0};
const legacy={...line,frames:undefined,aspectRatio:undefined,modelHash:undefined,facing:undefined};

// Preserve actual empty scenes, manual zero and pre-frame-counter recordings.
for(const row of [blank,manual,legacy]){
  assert.equal(hasObservation(row),true);
  assert.equal(volume(row),row.total);
  assert.equal(summary(row),'共 '+row.total+' 人次');
}
assert.equal(comparison(blank),'无差异');
assert.equal(resultStatus(legacy),'旧记录，帧数未知');
assert.equal(resultStatus({...line,incomplete:true}),'部分缺失');
assert.equal(summary(invalid),'未识别');
assert.equal(volume(invalid),null);
assert.equal(comparison(invalid),'');
const missing=normalizeResult({...invalid});
for(const key of ['total','forward','backward','current','peak','average'])assert.equal(missing[key],null);
assert.equal(missing.truth,12);
assert.equal(missing.frames,0);

// Invalid and even stale carried-over metrics cannot affect any total.
const mixed=totals([area,{...invalid,peak:999,average:999,total:999}]);
assert.equal(mixed.seconds,60);
assert.equal(mixed.validSeconds,30);
assert.equal(mixed.missing,1);
assert.equal(mixed.average,10);
assert.equal(mixed.total,12);
assert.equal(mixed.peak,14);
assert.equal(totals([area,invalid,second]).average,8.5);
assert.equal(totals([area,{...area,average:0}]).average,5);
const sparse=totals([{...area,observedSeconds:10},second]);
assert.equal(sparse.average,7);
assert.equal(sparse.validSeconds,20);
assert.equal(hasObservation({...area,observedSeconds:0}),false);
const allMissing=totals([invalid,missing]);
assert.equal(allMissing.validSeconds,0);
assert.equal(allMissing.missing,2);
for(const key of ['total','forward','backward','peak','average'])assert.equal(allMissing[key],null);
const traffic=totals([line,{...line,frames:0},{...line,incomplete:true}]);
assert.deepEqual([traffic.total,traffic.forward,traffic.backward,traffic.incomplete],[14,8,6,1]);
assert.equal(totals([manual]).total,0);
assert.equal(totals([blank]).total,0);

for(const row of [line,legacy,manual,blank])assert(comparable({...row,started:2000},row));
for(const changed of [{frames:0},{incomplete:true},{facing:'user'},{sensitivity:70},{aspectRatio:.5625},
    {modelHash:'body-b'},{modelHash:undefined},{aspectRatio:undefined},{head:true},{gate:undefined}]){
  assert.equal(comparable({...line,...changed,started:2000},line),false);
  assert.equal(comparable({...line,started:2000},{...line,...changed}),false);
}
assert(!comparable({...area,started:2000,sensitivity:70},area));

// CSV keeps the first 31 fields in their original order. Durations, frame
// count, manual truth and metadata survive even when measurements are absent.
const table=csv([invalid,{...line,source:'file',frames:0},manual,blank,area,legacy]);
const [headers,...data]=table.trim().split('\r\n').map(s=>s.slice(1,-1).split('","'));
assert.equal(headers[30],'过线规则');
for(const row of data)assert.equal(row.length,headers.length);
for(const row of data.slice(0,2)){
  assert.deepEqual(row.slice(8,15),Array(7).fill(''));
  assert.deepEqual(row.slice(21,23),['','']);
  assert.deepEqual(row.slice(26,28),['是','0']);
  assert.deepEqual(row.slice(31,33),['未识别','0']);
  assert.equal(row[7],'30');
}
assert.equal(data[0][20],'12');
assert.deepEqual(data[0].slice(33,36),['后置','1.7778','body-a']);
assert.equal(data[0][36],'未识别');
assert.equal(data[2][36],'');
assert.equal(data[5][39],'');
for(const row of data.slice(2,4))assert.deepEqual(row.slice(8,11),['0','0','0']);
assert.deepEqual(data[4].slice(11,15),['12','8','14','10']);
assert.equal(data[5][8],'7');
assert.equal(invalid.total,12); // Export is non-destructive.

let saved=JSON.stringify([invalid]);
const store=createStore({getItem:()=>saved,setItem:(_,value)=>{saved=value}});
assert.equal(store.list()[0].peak,null);
assert.equal(JSON.parse(saved)[0].peak,14); // Reading an old record does not rewrite it.
assert(store.add(invalid));
assert.equal(JSON.parse(saved)[0].peak,null);
console.log('PASS zero-frame results, valid zeroes, old records, comparisons, batch statistics and CSV');
