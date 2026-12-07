'use strict';
const assert=require('node:assert/strict');
const {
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
}=require('../src/beijing-time');

let checks=0;

// 1. Cross-day boundary: 2026-12-07 17:30 UTC is Dec 7 09:30 PST, but Dec 8 01:30 Beijing Time!
const cross=Date.parse('2026-12-07T17:30:05Z');
assert.equal(bjToday(cross),'2026-12-08');
assert.equal(bjTimeHm(cross),'01:30');
assert.equal(bjTimeHms(cross),'01:30:05');
assert.equal(bjDateTime(cross),'2026/12/08 01:30:05');
assert.equal(bjHeadingDate(cross),'2026 年 12 月 8 日 · 星期二');
assert.deepEqual(bjDayAndHour(cross),{day:'2026-12-08',hour:1});
checks++;

// 2. ISO week bounds in Beijing Time (Mon..Sun)
const mondayMorningBj=Date.parse('2026-12-07T00:30:00+08:00'); // Sunday 08:30 PST, Monday 00:30 BJT
assert.deepEqual(bjWeekBounds(mondayMorningBj),{start:'2026-12-07',end:'2026-12-13'});
const sundayNightBj=Date.parse('2026-12-06T23:50:00+08:00');
assert.deepEqual(bjWeekBounds(sundayNightBj),{start:'2026-11-30',end:'2026-12-06'});
checks++;

// 3. Day shifting across month/year boundaries
assert.equal(bjShiftDay('2026-12-01',-1),'2026-11-30');
assert.equal(bjShiftDay('2026-12-31',1),'2027-01-01');
assert.throws(()=>bjShiftDay('2026-02-30',1));
checks++;

// 4. Relative time in Beijing Time
const ref=Date.parse('2026-12-07T18:40:00+08:00');
assert.equal(bjRelativeTime(Date.parse('2026-12-07T02:30:00-08:00'),ref),'今天 18:30');
assert.equal(bjRelativeTime(Date.parse('2026-12-06T23:55:00+08:00'),ref),'昨天 23:55');
assert.equal(bjRelativeTime(Date.parse('2026-12-05T10:00:00+08:00'),ref),'12/05');
assert.equal(bjRelativeTime(Date.parse('2025-12-05T10:00:00+08:00'),ref),'2025/12/05');
checks++;

// 5. Feed ISO timestamp conversion (UTC -> BJT) while preserving date-only strings
assert.equal(bjIsoDay('2026-12-07T01:30:01Z'),'2026-12-07');
assert.equal(bjIsoTime('2026-12-07T01:30:01Z'),'09:30');
assert.equal(bjIsoDay('2026-12-06T18:00:00Z'),'2026-12-07');
assert.equal(bjIsoTime('2026-12-06T18:00:00Z'),'02:00');
assert.equal(bjIsoDay('2026-12-06'),'2026-12-06');
assert.equal(bjIsoTime('2026-12-06'),'12-06');
assert.equal(bjParts(cross).weekdayZh,'星期二');
checks++;

console.log(`PASS: ${checks} Beijing time (Asia/Shanghai) formatting, week bounds and cross-day checks`);
