// Preview only. Compare detections on the same image, never the two flow totals.
// Thresholds match the factory settings; an isolated weak box cannot switch models.
function boxes(input, min) {
  if (!Array.isArray(input)) return [];
  const kept = [];
  const valid = input.filter(b => b && [b.x,b.y,b.w,b.h,b.score].every(Number.isFinite)
    && b.score >= min && b.w > 0 && b.h > 0 && b.x + b.w / 2 >= 0 && b.x + b.w / 2 <= 1
    && b.y + b.h / 2 >= 0 && b.y + b.h / 2 <= 1);
  for (const box of valid.sort((a,b) => b.score - a.score)) {
    if (!kept.some(b => overlap(b,box) > .7)) kept.push(box);
  }
  return kept;
}

function overlap(a,b) {
  const w = Math.min(a.x+a.w,b.x+b.w) - Math.max(a.x,b.x);
  const h = Math.min(a.y+a.h,b.y+b.h) - Math.max(a.y,b.y);
  return w > 0 && h > 0 ? w*h/(a.w*a.h + b.w*b.h - w*h) : 0;
}

const reasons = {
  dense:'人群密集，头部更容易分辨',
  clipped:'画面下沿截断了行人',
  overlap:'多个行人相互遮挡',
  missing:'能看到头部，全身识别不足',
  extra:'头部识别覆盖更多行人',
  small:'远处人群较多，适合分区识别',
  speed:'全身识别更流畅',
  body:'全身较清晰',
  weak:'不同画面判断不一，建议试数',
  empty:'暂未发现清晰行人'
};
const strongHead = ['dense','clipped','overlap','missing'];
const isHead = key => strongHead.includes(key) || key === 'extra' || key === 'small';

function scene(sample, area) {
  if (!Array.isArray(sample?.body) || !Array.isArray(sample?.head)) return 'empty';
  const bodies = boxes(sample.body,.17), heads = boxes(sample.head,.30);
  const b = bodies.length, h = heads.length;
  const clear = heads.filter(t => t.score >= .45).length;
  const reliableHeads = clear >= Math.max(1, .25*h);
  const reliableBodies = bodies.some(t => t.score >= .25) || b >= 3;
  if (!reliableHeads && !reliableBodies) return 'empty';
  if (!reliableHeads) return 'body';
  if (!reliableBodies || !b) return 'missing';

  const small = heads.filter(t => t.h <= .08).length;
  const clipped = bodies.filter(t => t.y + t.h >= .985).length;
  const occluded = bodies.filter(t => bodies.some(u => u !== t && overlap(t,u) >= .24)).length;
  // A full crowd near the body detector's 50-box ceiling may contain many
  // more people. A count advantage alone can also be a detector artefact.
  if ((h >= 14 && small >= h/2 && h >= .8*b) || (b >= 48 && h >= 30)) return 'dense';
  if (h >= b+3 && h >= 1.5*b && clear >= 3) return 'missing';
  if (clipped >= b/2 && h >= .6*b) return 'clipped';
  if (occluded >= Math.max(2,.5*b) && h >= b && clear >= 2) return 'overlap';
  if (area && h >= 8 && small >= h/2 && h >= .8*b) return 'small';
  if (h > b && h >= 1.25*b && clear >= Math.min(3,b+1)) return 'extra';
  return 'body';
}

function medianMs(samples,key) {
  const times = samples.map(s => s?.[key]).filter(t => Number.isFinite(t) && t > 0).sort((a,b)=>a-b);
  const mid = Math.floor(times.length/2);
  return times.length ? (times[mid]+times[times.length-1-mid])/2 : 0;
}

// Advisory only. Matching small numbers of widely spaced observations can miss a pass.
export const warnBelowFps = head => head ? 3 : 5;

export function recommend({mode='line', samples=[], fallback='body', source='camera'}={}) {
  const realtime = mode === 'line' && source !== 'file';
  const headMs = medianMs(samples,'headMs'), bodyMs = medianMs(samples,'bodyMs');
  const slow = (ms,head=true) => realtime && ms > 1000/warnBelowFps(head);
  const result = (profile, key, evidence) => ({
    profile, reason:key==='weak'&&!realtime?'不同画面判断不一，请核对预览':reasons[key], evidence, slow:slow(profile === 'head' ? headMs : bodyMs, profile === 'head')
  });
  const votes = samples.map(s => scene(s,mode === 'area')).filter(k => k !== 'empty');
  if (!votes.length) return result(fallback,'empty','empty');
  const headVotes = votes.filter(isHead);
  if (headVotes.length*2 === votes.length) return result(fallback,'weak','weak');
  const evidence = votes.length === 1 && samples.length > 1 ? 'weak' : 'clear';
  if (headVotes.length*2 < votes.length) return result('body','body',evidence);

  // A slow head model is still preferable if feet are absent or occluded.
  // Only trade a marginal advantage for higher live throughput.
  const strong = headVotes.filter(k => strongHead.includes(k));
  if (strong.length*2 < votes.length && slow(headMs) && bodyMs && bodyMs < .7*headMs)
    return result('body','speed','weak');
  const frequency = new Map();
  for (const key of headVotes) frequency.set(key, (frequency.get(key) || 0) + 1);
  const [reason] = [...frequency.keys()].sort((a,b) => frequency.get(b)-frequency.get(a));
  return result('head',reason,evidence);
}
