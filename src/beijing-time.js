'use strict';

// Unified Beijing Time (Asia/Shanghai, UTC+8, no DST) helpers so the workbench
// always uses Beijing dates and clocks regardless of the host OS timezone.
const BJ_TZ='Asia/Shanghai';
const BJ_OFFSET_MS=8*60*60*1000;
const WEEKDAYS_ZH=['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];

const pad2=n=>String(n).padStart(2,'0');

function toMs(value=Date.now()){
 if(value instanceof Date)return value.getTime();
 if(typeof value==='number')return value;
 if(typeof value==='string'&&value.trim()){
  const parsed=Date.parse(value);
  if(Number.isFinite(parsed))return parsed;
 }
 return Date.now();
}

function bjParts(value=Date.now()){
 const ms=toMs(value);
 const d=new Date(ms+BJ_OFFSET_MS);
 const year=d.getUTCFullYear();
 const month=d.getUTCMonth()+1;
 const day=d.getUTCDate();
 const weekday=d.getUTCDay();
 const hour=d.getUTCHours();
 const minute=d.getUTCMinutes();
 const second=d.getUTCSeconds();
 const ymd=`${year}-${pad2(month)}-${pad2(day)}`;
 const hm=`${pad2(hour)}:${pad2(minute)}`;
 const hms=`${hm}:${pad2(second)}`;
 return{
  year,
  month,
  day,
  weekday,
  weekdayZh:WEEKDAYS_ZH[weekday],
  hour,
  minute,
  second,
  ymd,
  hm,
  hms,
  ymdHm:`${ymd} ${hm}`,
  ymdHms:`${year}/${pad2(month)}/${pad2(day)} ${hms}`
 };
}

function bjToday(now=Date.now()){
 return bjParts(now).ymd;
}

function bjTimeHm(value=Date.now()){
 return bjParts(value).hm;
}

function bjTimeHms(value=Date.now()){
 return bjParts(value).hms;
}

function bjDateTime(value=Date.now()){
 return bjParts(value).ymdHms;
}

function bjHeadingDate(now=Date.now()){
 const p=bjParts(now);
 return `${p.year} 年 ${p.month} 月 ${p.day} 日 · ${p.weekdayZh}`;
}

function bjDayAndHour(date=Date.now()){
 const p=bjParts(date);
 return{day:p.ymd,hour:p.hour};
}

function bjShiftDay(ymd,deltaDays){
 const s=String(ymd||'').trim();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s))throw new Error('日期无效。');
 const d=new Date(s+'T12:00:00Z');
 if(d.toISOString().slice(0,10)!==s)throw new Error('日期无效。');
 d.setUTCDate(d.getUTCDate()+Number(deltaDays||0));
 return d.toISOString().slice(0,10);
}

function bjWeekBounds(now=Date.now()){
 const p=bjParts(now);
 const isoOffset=(p.weekday+6)%7; // Monday=0 .. Sunday=6
 const start=bjShiftDay(p.ymd,-isoOffset);
 const end=bjShiftDay(start,6);
 return{start,end};
}

function bjRelativeTime(mtime,now=Date.now()){
 const ts=Number(mtime||0);
 if(!ts)return '';
 const cur=bjParts(ts);
 const ref=bjParts(now);
 if(cur.ymd===ref.ymd)return `今天 ${cur.hm}`;
 if(cur.ymd===bjShiftDay(ref.ymd,-1))return `昨天 ${cur.hm}`;
 if(cur.year===ref.year)return `${pad2(cur.month)}/${pad2(cur.day)}`;
 return `${cur.year}/${pad2(cur.month)}/${pad2(cur.day)}`;
}

function bjIsoDay(raw){
 const s=String(raw||'').trim();
 if(!s)return '未知日期';
 if(/^\d{4}-\d{2}-\d{2}$/.test(s))return s;
 if(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)){
  const ms=Date.parse(s);
  if(Number.isFinite(ms))return bjParts(ms).ymd;
 }
 return s.slice(0,10)||'未知日期';
}

function bjIsoTime(raw){
 const s=String(raw||'').trim();
 if(!s)return '--:--';
 if(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)){
  const ms=Date.parse(s);
  if(Number.isFinite(ms))return bjParts(ms).hm;
 }
 const m=s.match(/T(\d{2}:\d{2})/);
 return m?m[1]:s.slice(5,10)||'--:--';
}

module.exports={
 BJ_TZ,
 BJ_OFFSET_MS,
 bjParts,
 bjToday,
 bjTimeHm,
 bjTimeHms,
 bjDateTime,
 bjHeadingDate,
 bjDayAndHour,
 bjShiftDay,
 bjWeekBounds,
 bjRelativeTime,
 bjIsoDay,
 bjIsoTime
};
