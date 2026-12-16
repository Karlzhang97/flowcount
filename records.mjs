import {validDuration,hasObservation,normalizeResult,volume} from './intervals.mjs';
import {review} from './quality.mjs';

const storageKey = 'flowcount.records.v1';

export function createStore(storage) {
  let records = new Map();
  // Retry unsaved changes alongside fresh records from other tabs.
  const pending = new Map();

  function refresh() {
    if (!storage) return false;
    try {
      const rows = JSON.parse(storage.getItem(storageKey) ?? '[]');
      if (!Array.isArray(rows)) return false;
      records = new Map(rows
        .filter(r => typeof r?.id === 'string' && Number.isFinite(r.started))
        .map(r => [r.id, r]));
      for (const [id, row] of pending) {
        if (row) records.set(id, row);
        else records.delete(id);
      }
      return true;
    } catch {
      return false;
    }
  }

  function change(id, row) {
    const readable = refresh();
    if (row) records.set(id, row);
    else if (!records.delete(id)) return false;
    if (!storage) return false;
    pending.set(id, row);
    if (!readable) return false;
    try {
      storage.setItem(storageKey, JSON.stringify([...records.values()]));
      pending.clear();
      return true;
    } catch {
      return false;
    }
  }

  return {
    list() {
      refresh();
      return [...records.values()].sort((a, b) => b.started - a.started).map(r => normalizeResult({ ...r }));
    },
    add(record) { return change(record.id, normalizeResult({ ...record })); },
    remove(id) { return change(id, null); }
  };
}

const pad = n => String(n).padStart(2, '0');

export function formatTime(seconds) {
  const time = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor(time / 60) % 60;
  return (hours ? pad(hours) + ':' : '') + pad(minutes) + ':' + pad(time % 60);
}

export function dateLabel(timestampMs) {
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) return '';
  const date = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
  return date + ' ' + [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':');
}

export function summary(record) {
  if (!hasObservation(record)) return '未识别';
  return record.mode === 'area' ? `峰值 ${record.peak} 人` : `共 ${record.total} 人次`;
}

export function resultStatus(r) {
  if(!hasObservation(r))return '未识别';
  if(r.incomplete)return '部分缺失';
  if(r.source!=='manual'&&r.frames==null)return '旧记录，帧数未知';
  return '有效';
}

export const cameraLabel=r=>r.source!=='camera'?'':r.facing==='environment'?'后置':r.facing==='user'?'前置':'';

const sources = { camera: '摄像头', file: '导入视频', manual: '手动计数' };
const directions = { both: '双向', in: '仅进入', out: '仅离开' };

function cell(value) {
  let text = String(value ?? '');
  // Spreadsheet programs can evaluate formula prefixes even in quoted fields.
  if (/^[\s\x00-\x1f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function comparison(r){
  if(r.truth==null||!hasObservation(r))return '';
  const diff=Math.abs(volume(r)-r.truth);
  return r.truth===0?(diff?'基准为零，差 '+diff:'无差异'):(100*diff/r.truth).toFixed(1)+'%';
}
export function csv(records) {
  const rows = [[
    '开始时间', '采样点位', '来源', '计数方式', '计数方向', '计时方式', '设定时长(秒)',
    '实际时长(秒)', '过线人次', '进入人次', '离开人次', '区域累计轨迹数', '结束时人数',
    '峰值人数', '平均人数', '结束原因','灵敏度','平均处理帧率','平均推理耗时(ms)','范围坐标','人工基准(过线或峰值)','绝对误差','相对误差','识别模型','连续采样组','轮次','是否满时长','识别帧数','识别模式','选择依据','过线规则',
    '数据状态','有效时长(秒)','摄像头朝向','画面宽高比','模型标识',
    '采样检查','复核原因','覆盖估计(秒)','机位稳定性','画面抽查次数','移动提示样本数'
  ]];
  for (const row of records) {
    const r=normalizeResult({...row});
    const valid=hasObservation(r);
    const check=review(r);
    const line = r.mode === 'line';
    const down = r.timer === 'down';
    rows.push([
      dateLabel(r.started), r.place, sources[r.source], line ? '过线计数' : '区域计数',
      line ? directions[r.direction] : '', down ? '倒计时' : '正计时', down ? r.target : '',
      r.seconds, line ? r.total : '', line ? r.forward : '', line ? r.backward : '',
      line ? '' : r.total, line ? '' : r.current, line ? '' : r.peak, line ? '' : r.average, r.reason,
      r.sensitivity,r.fps,r.ms,r.zone,r.truth,r.truth==null||!valid?'':Math.abs(volume(r)-r.truth),comparison(r),r.source==='manual'?'':r.head?(line?'人头':'人头四分区'):'全身',r.batch,r.round,down?(r.seconds>=r.target?'是':'否'):'',r.frames,
      r.selection==='auto'?'自动':r.selection?'指定模型':'',r.selection==='auto'?r.modelReason:'',
      r.gate==='band-v1'?'双边界确认':line&&r.source!=='manual'?'单线':'',
      resultStatus(r),validDuration(r),cameraLabel(r),r.aspectRatio,r.modelHash,
      check?.level,check?.reasons.join('。'),r.coveredSeconds,check?.movement,r.quality?.samples,r.quality?.moving
    ]);
  }
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
