const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const util = require('../utils/util');
const scheduleForm = require('../utils/schedule-form');
const memberBooking = require('../utils/member-booking');
const memberLedger = require('../utils/member-ledger');
const studioLedger = require('../utils/studio-ledger');
const pageHelpers = {
  'schedule-form': scheduleForm,
  'member-booking': memberBooking,
  'member-ledger': memberLedger,
  'studio-ledger': studioLedger,
  'banner-image': require('../utils/banner-image'),
  visuals: require('../utils/visuals'),
  util
};
function page(file, api, http={login:()=>Promise.resolve()}, wxOverrides={}, vmOverrides={}) {
  let definition; const navigations=[], app = {};
  const wx={showToast(){},redirectTo:x=>navigations.push(x.url),navigateTo:x=>navigations.push(x.url),navigateBack(){},...wxOverrides};
  function pageRequire(name) {
    if (name.includes('services/api') || name === '../api') return api;
    if (name.includes('request')) return http;
    return pageHelpers[path.basename(name)] || util;
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{Page:p=>definition=p,getApp:()=>app,require:pageRequire,wx,console,Date,Promise,setTimeout,clearTimeout,...vmOverrides});
  const instance={data:JSON.parse(JSON.stringify(definition.data)),setData(update){Object.assign(this.data,update);}};
  for(const [key,value] of Object.entries(definition))if(typeof value==='function')instance[key]=value.bind(instance);
  return {instance,navigations};
}
test('Shanghai dates: Monday, Sunday, cross month and year',()=>{
  assert.deepEqual(util.weekRange(false,Date.parse('2026-10-12T04:00Z')),{fromDate:'2026-10-12',toDate:'2026-10-18'});
  assert.deepEqual(util.weekRange(false,Date.parse('2026-10-18T04:00Z')),{fromDate:'2026-10-12',toDate:'2026-10-18'});
  assert.deepEqual(util.weekRange(true,Date.parse('2026-10-18T04:00Z')),{fromDate:'2026-10-19',toDate:'2026-10-25'});
  assert.deepEqual(util.weekRange(false,Date.parse('2026-11-01T04:00Z')),{fromDate:'2026-10-26',toDate:'2026-11-01'});
  assert.deepEqual(util.weekRange(false,Date.parse('2027-01-01T04:00Z')),{fromDate:'2026-12-28',toDate:'2027-01-03'});
  assert.equal(util.localDate(1,Date.parse('2026-12-31T16:30Z')),'2027-01-02');
});
test('FREE private initial loading, coach preselection and no package/order/payment call',async()=>{
  const calls=[];const api={bookingRules:async()=>({bookingMode:'FREE'}),coaches:async()=>[{id:1},{id:2}],myPackages:()=>{throw Error('must not load packages');},coachSchedules:async id=>{calls.push(id);return [{id:10,courseType:'PRIVATE',bookable:true}];},createBooking:async body=>{calls.push(body);return {bookingId:20};}};
  const {instance:p,navigations}=page('pages/private-booking/private-booking.js',api);p.onLoad({coachId:'2'});await p.onShow();assert.equal(p.data.coachIndex,1);assert.equal(calls[0],2);
  await p.submit({currentTarget:{dataset:{sid:10}}});assert.equal(calls[1].scheduleId,10);assert.equal(calls[1].userPackageId,undefined);assert.equal(navigations.length,1);
  await p.onCoach({detail:{value:0}});assert.equal(calls.at(-1),1);
});
test('PACKAGE private branch keeps selected package',async()=>{
  let payload;const api={bookingRules:async()=>({bookingMode:'PACKAGE'}),coaches:async()=>[{id:1}],myPackages:async()=>[{id:9,type:'PRIVATE',name:'私教卡'}],coachSchedules:async()=>[{id:10,courseType:'PRIVATE',bookable:true}],createBooking:async body=>{payload=body;return {bookingId:1};}};
  const {instance:p}=page('pages/private-booking/private-booking.js',api);p.onLoad({});await p.onShow();await p.submit({currentTarget:{dataset:{sid:10}}});assert.equal(payload.userPackageId,9);
});
test('confirmation prevents double clicks, refreshes failure and permits corrected retry',async()=>{
  let submits=0,loads=0;const api={bookingRules:async()=>({bookingMode:'FREE'}),scheduleDetail:async()=>{loads++;return {id:1,bookable:true};},createBooking:async()=>{if(++submits===1)throw {message:'名额发生变化'};return {bookingId:3};}};
  const {instance:p}=page('pages/booking-confirm/booking-confirm.js',api);p.onLoad({scheduleId:1});await p.onShow();const first=p.submit();p.submit();await first;assert.equal(submits,1);assert.equal(loads,2);assert.equal(p.data.submitting,false);assert.equal(p.data.error,'名额发生变化');await p.submit();assert.equal(submits,2);
});
test('failed confirmation refresh blocks stale booking and offers another schedule', async () => {
  let lookups = 0, attempts = 0;
  const api = {
    bookingRules: async () => ({ bookingMode: 'FREE' }),
    scheduleDetail: async () => {
      if (++lookups === 2) throw new Error('网络异常');
      return { id: 10, bookable: true };
    },
    createBooking: async () => {
      if (++attempts === 1) throw new Error('场次已满');
      return { bookingId: 20 };
    }
  };
  let switched;
  const { instance: p } = page('pages/booking-confirm/booking-confirm.js', api, undefined, { switchTab: ({url}) => { switched = url; } });
  p.onLoad({ scheduleId: 10 });
  await p.onShow();
  await p.submit();
  assert.equal(p.data.schedule, null);
  assert.equal(p.data.loadError, '网络异常');
  assert.equal(p.data.error, '场次已满');
  await p.submit();
  assert.equal(attempts, 1);
  p.goCourse();
  assert.equal(switched, '/pages/course/course');
  await p.retry();
  await p.submit();
  assert.equal(attempts, 2);
});
test('course detail and coach timetable reload when returning',async()=>{
  let count=0;const api={courseDetail:async()=>({id:1}),courseSchedules:async()=>{count++;return [];},bookingRules:async()=>({bookingMode:'FREE'}),courseReviews:async()=>({list:[]}),get:async()=>{count++;return [];}};
  const {instance:p}=page('pages/course-detail/course-detail.js',api);p.onLoad({id:1});await p.onShow();await p.onShow();assert.equal(count,2);
  const {instance:c}=page('coach-end/schedule/schedule.js',api);c.onLoad();await c.onShow();await c.onShow();assert.equal(count,4);
});
test('coach selects either course type and arbitrary start minute, then books for a confirmed member', async () => {
  const requests = [];
  const approved = { status: 'APPROVED', courseStatus: 'ON_SHELF' };
  const courses = [
    { ...approved, courseId: 11, courseName: '器械小班', courseType: 'GROUP', durationMinutes: 50 },
    { ...approved, courseId: 12, courseName: '一对一', courseType: 'PRIVATE', durationMinutes: 45 },
    { ...approved, courseId: 13, courseName: '已下架', courseStatus: 'OFF_SHELF' }
  ];
  const api = {
    get: async url => url.endsWith('/my') ? courses : [{ id: 5, name: '练习室', capacity: 4 }],
    post: async (url, body) => {
      requests.push({ url, body });
      if (url.endsWith('/booking-member')) return { userId: 51, nickname: '测试会员' };
      if (url.endsWith('/book')) return { bookingId: 21, scheduleId: 17 };
      return 19;
    }
  };
  const date = util.localDate(3);
  const wx = { setNavigationBarTitle() {}, showModal: options => options.success({ confirm: true }) };
  const group = page('coach-end/schedule-create/schedule-create.js', api, undefined, wx).instance;
  await group.onLoad({ date });
  assert.equal(group.data.courseChoices.length, 3);
  assert.equal(group.data.courseChoices[1], '器械小班 · 团课');
  group.onCourse({ detail: { value: 1 } });
  group.onRoom({ detail: { value: 1 } });
  group.onStart({ detail: { value: '14:37' } });
  await group.submit();
  assert.equal(requests[0].url, '/api/coach-end/schedules');
  assert.equal(requests[0].body.endTime, '15:27');
  assert.equal(requests[0].body.maxCapacity, 4);

  const { instance: privateClass, navigations } = page('coach-end/schedule-create/schedule-create.js', api, undefined, wx);
  await privateClass.onLoad({ date, mode: 'booking' });
  privateClass.onCourse({ detail: { value: 2 } });
  privateClass.onRoom({ detail: { value: 1 } });
  privateClass.onStart({ detail: { value: '18:17' } });
  privateClass.onReason({ detail: { value: '已确认' } });
  await privateClass.submit();
  assert.equal(requests.length, 1);
  privateClass.onMember({ detail: { value: 'MB12345' } });
  await privateClass.lookupMember();
  await privateClass.submit();
  assert.equal(requests[1].url, '/api/coach-end/schedules/booking-member');
  assert.equal(requests[2].url, '/api/coach-end/schedules/book');
  assert.equal(requests[2].body.userId, 51);
  assert.equal(requests[2].body.schedule.maxCapacity, 1);
  assert.equal(requests[2].body.schedule.endTime, '19:02');
  assert.equal(navigations[0], '/coach-end/students/students?scheduleId=17');
});
test('course failures are distinct from empty results and date selection follows configured window',async()=>{
  const api={bookingRules:async()=>({bookingMode:'FREE',advanceDays:3}),schedules:async()=>{throw {message:'服务不可用'};}};
  const {instance:p}=page('pages/course/course.js',api);await p.onShow();assert.equal(p.data.days.length,4);assert.equal(p.data.error,'服务不可用');assert.equal(p.data.loading,false);
});
test('returning to the timetable refreshes booked and cancelled slots, including full classes', async () => {
  const date = util.localDate(1);
  const slot = { scheduleId: 42, courseDate: date, startTime: '09:00', endTime: '10:00' };
  let status = 'BOOKED';
  const api = {
    bookingRules: async () => ({ advanceDays: 1, waitlistEnabled: true }),
    schedules: async ({ date: selected }) => selected === date ? [
      { id: 42, courseDate: date, bookable: false, bookingStatus: 'FULL' }
    ] : [],
    myBookings: async () => [{ ...slot, status }]
  };
  const app = { globalData: { token: 'member' }, courseTabDate: date };
  const { instance: p, navigations } = page('pages/course/course.js', api, undefined, {}, { getApp: () => app });
  const tap = { currentTarget: { dataset: { id: 42 } } };
  await p.onShow();
  assert.equal(p.data.schedules[0].bookedText, '已预约');
  assert.equal(p.data.schedules[0].canWaitlist, false);
  p.goDetail(tap);
  assert.equal(navigations.length, 0);
  status = 'CANCELLED';
  await p.onShow();
  assert.equal(p.data.schedules[0].bookedText, '');
  assert.equal(p.data.schedules[0].canWaitlist, true);
  p.goDetail(tap);
  assert.deepEqual(navigations, ['/pages/booking-confirm/booking-confirm?scheduleId=42']);
});
test('home only replaces preset banners and keeps studio uploads and their destination', async () => {
  const uploaded = 'https://example.org/assets/banner/main.png';
  const api = {
    studio: async () => ({}),
    home: async () => ({ banners: [
      { id: 1, imageUrl: '/assets/banner/main.png' },
      { id: 2, imageUrl: '/assets/banner/posture.png' },
      { id: 3, imageUrl: uploaded, linkType: 'COURSE', linkValue: '4' }
    ] })
  };
  const { instance: p, navigations } = page('pages/index/index.js', api);
  await p.loadContent();
  const [main, posture, custom] = p.data.banners;
  assert.equal(main.signature, true);
  assert.equal(posture.presetImage, '/assets/uni/stretch.jpg');
  assert.equal(custom.imageUrl, uploaded);
  assert.equal(custom.signature, false);
  assert.equal(custom.presetImage, '');
  p.openBanner({ currentTarget: { dataset: { index: 2 } } });
  assert.deepEqual(navigations, ['/pages/course-detail/course-detail?id=4']);
});
test('unbookable confirmation cannot submit',async()=>{
  let calls=0;const api={bookingRules:async()=>({bookingMode:'FREE'}),scheduleDetail:async()=>({bookable:false,bookingStatus:'DEADLINE'}),createBooking:()=>calls++};
  const {instance:p}=page('pages/booking-confirm/booking-confirm.js',api);p.onLoad({scheduleId:1});await p.onShow();await p.submit();assert.equal(calls,0);
});
test('member bookings put the closest class first and keep history local to the tab', async () => {
  const pending = [];
  const api = { myBookings: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) };
  const { instance: p } = page('pages/booking/booking.js', api);
  const first = p.load(), second = p.load();
  const slot = { courseDate: '2099-11-27', endTime: '21:00' };
  pending[1].resolve([
    { ...slot, id: 90, status: 'CANCELLED', startTime: '17:00' },
    { ...slot, id: 30, status: 'BOOKED', startTime: '19:00' },
    { ...slot, id: 20, status: 'BOOKED', startTime: '18:00' }
  ]);
  await second;
  pending[0].resolve([]);
  await first;
  assert.equal(p.data.nextBooking.id, 20);
  assert.equal(p.data.upcoming[0].id, 30);
  assert.equal(p.data.history[0].id, 90);
  p.selectTab({ currentTarget: { dataset: { tab: 'history' } } });
  assert.equal(p.data.tab, 'history');
  assert.equal(pending.length, 2);
  const failure = p.load();
  pending[2].reject({ message: '网络异常' });
  await failure;
  assert.equal(p.data.error, '网络异常');
  const retry = p.load();
  pending[3].resolve([]);
  await retry;
  assert.equal(p.data.history.length, 0);
  assert.equal(p.data.error, '');
});
test('changing dates clears obsolete slots even when the new date fails', async () => {
  let requests = 0;
  const api = {
    bookingRules: async () => ({ advanceDays: 2 }),
    schedules: async () => {
      if (++requests === 2) throw new Error('弱网');
      return [{ id: requests === 1 ? 10 : 11, bookable: true, difficulty: 'BEGINNER' }];
    }
  };
  const { instance: p, navigations } = page('pages/course/course.js', api);
  await p.onShow();
  assert.equal(p.data.schedules[0].difficultyText, '入门');
  const change = p.onDay({ currentTarget: { dataset: { i: 1 } } });
  assert.equal(p.data.schedules.length, 0);
  await change;
  p.goDetail({ currentTarget: { dataset: { id: 10 } } });
  assert.equal(navigations.length, 0);
  assert.equal(p.data.error, '弱网');
  await p.retry();
  assert.equal(p.data.dayIndex, 1);
  p.goDetail({ currentTarget: { dataset: { id: 11 } } });
  assert.equal(navigations[0], '/pages/booking-confirm/booking-confirm?scheduleId=11');
});
test('course results prioritize bookable slots, show filter labels and retain the chosen date after rules retry', async () => {
  let ruleCalls = 0;
  const requests = [];
  const api = {
    bookingRules: async () => {
      if (++ruleCalls === 2) throw new Error('网络异常');
      return { advanceDays: 2, waitlistEnabled: true };
    },
    schedules: async params => {
      requests.push(params);
      return [
        { id: 1, bookable: false },
        { id: 2, bookable: false, bookingStatus: 'FULL' },
        { id: 3, bookable: true, courseType: 'PRIVATE' }
      ];
    }
  };
  const { instance: p } = page('pages/course/course.js', api);
  await p.onShow();
  assert.equal(Array.from(p.data.schedules, row => row.id).join(','), '3,2,1');
  assert.equal(p.data.schedules[0].typeText, '私教课');
  await p.onDay({ currentTarget: { dataset: { i: 1 } } });
  const date = requests.at(-1).date;
  await p.onTime({ currentTarget: { dataset: { v: 'EVENING' } } });
  await p.onDifficulty({ currentTarget: { dataset: { v: 'BEGINNER' } } });
  assert.equal(p.data.filterSummary, '晚上 · 入门');
  await p.onShow();
  await p.retry();
  assert.equal(requests.at(-1).date, date);
  assert.equal(requests.at(-1).timeOfDay, 'EVENING');
});
test('a failed private-coach change cannot submit the previous coach slot', async () => {
  let submitted = false;
  const api = {
    bookingRules: async () => ({ bookingMode: 'FREE' }), coaches: async () => [{ id: 1 }, { id: 2 }],
    coachSchedules: async id => {
      if (id === 2) throw new Error('弱网');
      return [{ id: 10, courseType: 'PRIVATE', bookable: true }];
    },
    createBooking: async () => { submitted = true; }
  };
  const { instance: p } = page('pages/private-booking/private-booking.js', api);
  p.onLoad({});
  await p.onShow();
  await p.onCoach({ detail: { value: 1 } });
  await p.submit({ currentTarget: { dataset: { sid: 10 } } });
  assert.equal(p.data.schedules.length, 0);
  assert.equal(submitted, false);
});
test('home keeps the next booking and all dates available after booking', async () => {
  let hasBooking = true, queries = 0;
  const tomorrow = util.localDate(1), later = util.localDate(3);
  const slots = [30, 31, 32, 33, 34].map((id, index) => ({
    id, courseDate: index < 4 ? tomorrow : later, startTime: '09:00', endTime: '10:00', bookable: true
  }));
  const api = {
    home: async () => ({ coaches: [{ id: 5, coachId: 47, coachName: '林教练' }] }), studio: async () => null,
    myBookings: async () => hasBooking ? [{ id: 51, scheduleId: 30, status: 'BOOKED', courseDate: tomorrow, startTime: '09:00', endTime: '10:00' }] : [],
    schedules: async params => { assert.equal(params.onlyAvailable, true); queries++; return slots; }
  };
  const { instance: p, navigations } = page('pages/index/index.js', api);
  await p.load();
  assert.equal(p.data.nextBooking.id, 51);
  assert.equal(p.data.upcomingCount, 1);
  assert.equal(queries, 1);
  assert.equal(p.data.availableTotal, 4);
  assert.equal(p.data.selectedDate, tomorrow);
  assert.equal(p.data.available[0].id, 31);
  p.toggleAvailability();
  assert.equal(p.data.available.length, 3);
  p.selectDay({ currentTarget: { dataset: { date: later } } });
  assert.equal(p.data.available[0].id, 34);
  p.goCoach({ currentTarget: { dataset: { id: p.data.coaches[0].coachId } } });
  assert.equal(navigations[0], '/pages/coach-detail/coach-detail?id=47');
  hasBooking = false;
  await p.load();
  assert.equal(p.data.nextBooking, null);
  assert.equal(p.data.available[0].id, 34);
  assert.equal(p.data.availableTotal, 5);
  assert.equal(queries, 2);
});
test('home opens upcoming bookings before check-in and offers details and scan when open', () => {
  const app = {};
  let switched;
  const { instance: p, navigations } = page('pages/index/index.js', {}, undefined,
    { switchTab: ({ url }) => { switched = url; } }, { getApp: () => app });
  p.setData({ nextBooking: { id: 51, canCheckin: false } });
  p.openNextBooking();
  assert.equal(switched, '/pages/booking/booking');
  assert.equal(app.bookingTab, 'upcoming');
  p.checkin();
  assert.equal(navigations.length, 0);
  p.setData({ nextBooking: { id: 51, canCheckin: true } });
  p.openNextBooking();
  p.checkin();
  assert.deepEqual(navigations, ['/pages/booking-detail/booking-detail?id=51', '/pages/checkin/checkin?bookingId=51']);
});
test('booking result can return to the original list or open the confirmed booking', async () => {
  let back = 0;
  let stack = [{}, {}];
  const { instance: p, navigations } = page('pages/booking-success/booking-success.js', { bookingDetail: async () => ({ id: 21, courseName: '核心训练' }) }, undefined,
    { navigateBack: () => { back++; } }, { getCurrentPages: () => stack });
  await p.onLoad({ id: '21', private: '1' });
  assert.equal(p.data.booking.courseName, '核心训练');
  p.continueBooking();
  assert.equal(back, 1);
  p.viewBooking();
  assert.equal(navigations[0], '/pages/booking-detail/booking-detail?id=21');
  stack = [{}];
  p.continueBooking();
  assert.equal(navigations[1], '/pages/private-booking/private-booking');
});
test('private booking only offers existing bookable private slots', async () => {
  const bookings = [];
  const api = {
    bookingRules: async () => ({ bookingMode: 'FREE' }), coaches: async () => [{ id: 1 }],
    coachSchedules: async () => [
      { id: 10, courseType: 'PRIVATE', bookable: false },
      { id: 11, courseType: 'GROUP', bookable: true }
    ],
    createBooking: async input => { bookings.push(input); return { bookingId: 21 }; }
  };
  const { instance: p } = page('pages/private-booking/private-booking.js', api);
  p.onLoad({});
  await p.onShow();
  assert.equal(p.data.schedules.length, 0);
  for (const sid of [10, 11, 12]) await p.submit({ currentTarget: { dataset: { sid } } });
  assert.equal(bookings.length, 0);
});
test('member ledger keeps balances independent and only reloads the selected tab', async () => {
  const requests = [];
  let entriesReply;
  const http = {
    ensureLogin: () => true, captureAuthContext: () => ({}), isAuthContextCurrent: () => true,
    get: async (url, params) => {
      requests.push({ url, params });
      if (url === '/api/my/wallet') return { accounts: [{ bucket: 'GENERAL', balance_fen: 88000 }] };
      if (url === '/api/my/wallet/entries') return new Promise(resolve => { entriesReply = resolve; });
      throw new Error('明细暂不可用');
    }
  };
  const { instance: p } = page('pages/studio-ledger/studio-ledger.js', {}, http);
  p.onLoad({});
  const initial = p.onShow();
  await p.selectTab({ currentTarget: { dataset: { tab: 'history' } } });
  assert.equal(p.data.accounts[0].amount, '¥880.00');
  assert.equal(p.data.listError, '明细暂不可用');
  entriesReply([{ id: 99, delta_fen: -100 }]);
  await initial;
  assert.equal(p.data.groups.length, 0);
  assert.equal(requests.filter(item => item.url === '/api/my/wallet').length, 1);
});
test('member billing uses charge signs, paid or pending states, and actual posting dates', () => {
  const entries = memberLedger.ledgerRows([
    { id: 1, kind: 'COURSE', delta_fen: -12000, after_fen: 88000, bucket: 'GENERAL',
      course_name: '核心小班', course_start_at: '2026-09-25T18:30:00',
      business_at: '2026-09-25T18:30:00', posted_at: '2026-11-27T09:10:00' },
    { id: 2, kind: 'REVERSAL', delta_fen: 12000, after_fen: 100000, posted_at: '2026-11-27T09:11:00' }
  ], 'entries');
  assert.equal(entries[0].caption, '2026-11-27 入账');
  assert.equal(entries[0].rows[0].title, '课程扣费 · 核心小班');
  assert.equal(entries[0].rows[0].note, '课程时间 2026-09-25 18:30');
  assert.equal(entries[0].rows[0].postedText, '09:10');
  assert.equal(entries[0].rows[0].amount, '−¥120.00');
  assert.match(entries[0].rows[0].note, /2026-09-25/);
  assert.equal(entries[0].rows[1].amount, '+¥120.00');
  const history = memberLedger.ledgerRows([
    { id: 3, settlement: 'NO_WALLET_DEBIT', settlement_basis: 'NO_CHARGE', start_at: '2026-11-25T11:00', reported_fen: 20000 },
    { id: 4, settlement: 'WAITING_BALANCE', amount_fen: 28000, start_at: '2026-11-25T12:00' }
  ], 'history');
  assert.equal(history[0].rows[0].status, '未扣款');
  assert.equal(history[0].rows[0].amount, '');
  assert.match(history[0].rows[0].note, /历史登记 ¥200.00（本次未扣余额）/);
  assert.equal(history[0].rows[1].status, '待扣费');
  assert.equal(history[0].rows[1].amount, '¥280.00');
});
test('check-in shows the studio opening time and cancellation only shows applicable fees', () => {
  const b = { status: 'BOOKED', courseDate: '2099-11-27', startTime: '18:30', endTime: '19:30' };
  assert.equal(memberBooking.bookingDisplay(b).checkinText, '18:00 开始签到');
  assert.equal(memberBooking.bookingDisplay(b).feeText, '');
  const pending = memberBooking.bookingDisplay({
    ...b, status: 'CANCELLED', cancellationTerms: { lateFeeFen: 5000, state: 'ELIGIBLE' }
  });
  assert.match(pending.feeText, /暂未扣款/);
});
test('visible booking detail refreshes the server state when check-in opens and stops on hide', async () => {
  let now = Date.parse('2026-11-28T17:59:50+08:00');
  const timers = new Map();
  let requests = 0, seq = 0;
  class TestDate extends Date { static now() { return now; } }
  const api = { bookingDetail: async () => {
    requests++;
    return {
      status: 'BOOKED', canCheckin: now >= Date.parse('2026-11-28T18:00:00+08:00'),
      courseDate: '2026-11-28', startTime: '18:30', endTime: '19:30'
    };
  } };
  const { instance: p } = page('pages/booking-detail/booking-detail.js', api, { ensureLogin: () => true }, {}, {
    Date: TestDate,
    setTimeout: (callback, delay) => { timers.set(++seq, { callback, delay }); return seq; },
    clearTimeout: id => timers.delete(id)
  });
  p.onLoad({ id: 1 });
  await p.onShow();
  assert.equal(p.data.b.checkinText, '18:00 开始签到');
  assert.equal(timers.get(1).delay, 10500);

  now += 10500;
  timers.get(1).callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 2);
  assert.equal(p.data.b.canCheckin, true);

  now = Date.parse('2026-11-28T17:59:50+08:00');
  await p.onShow();
  assert.equal(timers.size, 1);
  const scheduled = timers.get(2);
  p.onHide();
  assert.equal(timers.size, 0);
  scheduled.callback();
  assert.equal(requests, 3);
});
test('check-in confirmation returns to its matching booking detail', () => {
  let back = 0;
  const previous = { route: 'pages/booking-detail/booking-detail', id: '12' };
  const { instance: p, navigations } = page('pages/checkin/checkin.js', {}, undefined, { navigateBack: () => { back++; } },
    { getCurrentPages: () => [previous, {}] });
  p.bookingId = '12';
  p.returnToBooking();
  assert.equal(back, 1);
  assert.equal(navigations.length, 0);
  previous.route = 'pages/index/index';
  p.returnToBooking();
  assert.equal(navigations[0], '/pages/booking-detail/booking-detail?id=12');
});
test('a sold out class cannot use waitlist when the capability is disabled',async()=>{
  let joins=0;
  const api={bookingRules:async()=>({bookingMode:'FREE',waitlistEnabled:false}),
    scheduleDetail:async()=>({bookable:false,bookingStatus:'FULL'}),joinWaitlist:()=>{joins++;}};
  const {instance:p}=page('pages/booking-confirm/booking-confirm.js',api);
  p.onLoad({scheduleId:1});await p.onShow();await p.joinWaitlist();
  assert.equal(p.data.waitlistEnabled,false);assert.equal(joins,0);
});
test('member attendance uses camera-only lookup and sends the booking ID with an onsite code',async()=>{
  const code='YOYI-CHECKIN:Aa1234567890123456789012';
  let scanner,calls=[];
  const api={bookingDetail:async()=>({canCheckin:true,status:'BOOKED'}),checkin:async(...args)=>calls.push(args)};
  const {instance:p}=page('pages/checkin/checkin.js',api,undefined,{scanCode:options=>{scanner=options;}});
  await p.onLoad({bookingId:'12'});p.scan();
  assert.equal(scanner.onlyFromCamera,true);scanner.success({result:'scheduleId=99'});scanner.complete();
  assert.equal(calls.length,0);p.scan();scanner.success({result:code});scanner.complete();
  await Promise.resolve();assert.deepEqual(calls,[['12',code]]);assert.equal(p.data.checked,true);
});
test('member login requires the agreement checkbox and honors unchecking it', () => {
  const { instance: p } = page('pages/login/login.js', {});
  assert.equal(p.requireAgree(), false);
  p.onAgreementChange({ detail: { value: ['policy'] } });
  assert.equal(p.requireAgree(), true);
  p.onAgreementChange({ detail: { value: [] } });
  assert.equal(p.requireAgree(), false);
});
test('affected WXML event bindings resolve to actual Page methods',()=>{
  for(const file of ['pages/login/login','pages/index/index','pages/profile/profile','pages/studio-ledger/studio-ledger','pages/booking/booking','pages/booking-detail/booking-detail','pages/course/course','pages/course-detail/course-detail','pages/booking-confirm/booking-confirm','pages/private-booking/private-booking','pages/checkin/checkin','coach-end/schedule/schedule','coach-end/schedule-create/schedule-create']){
    const {instance}=page(file+'.js',{});const wxml=fs.readFileSync(path.join(__dirname,'..',file+'.wxml'),'utf8');
    for(const match of wxml.matchAll(/(?:bind|catch)(?::)?(?:tap|change|input|submit)="([A-Za-z][A-Za-z0-9_]*)"/g))assert.equal(typeof instance[match[1]],'function',file+': '+match[1]);
  }
});

test('historical zero-amount settlement refreshes without Mock or WeChat payment',async()=>{
  let loads=0;const api={createPay:async()=>({settled:true,mock:false}),mockPay:()=>assert.fail('must not use Mock payment'),orderDetail:async()=>{loads++;return {status:'PAID'};}};
  const {instance:p}=page('pages/order-detail/order-detail.js',api);p.orderId=1;await p.pay();assert.equal(loads,1);assert.equal(p.data.order.status,'PAID');
});
