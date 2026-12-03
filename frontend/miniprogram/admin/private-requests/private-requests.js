const u = require('../common');
const { endTime, futureStart } = require('../../utils/schedule-form');
const { requestDisplay } = require('../../utils/private-request');

const path = '/admin/private-lesson-requests';
const suggestedStarts = { MORNING: '09:00', AFTERNOON: '14:00', EVENING: '18:00' };

Page({
  data: {
    rows: [], closed: false, page: 1, more: false, busy: false, error: '',
    active: null, fields: [], form: {}, endsAt: '', courses: [], coaches: [], classrooms: [], qualifications: []
  },
  onShow() {
    if (u.guard('schedule:create')) return this.load();
  },
  onPullDownRefresh() { return this.load(); },
  load() { return u.run(this, () => this.fetchRows(1)); },
  async fetchRows(page) {
    const result = await u.api.get(path, { page, closed: this.data.closed });
    const rows = result.list.map(row => {
      const display = requestDisplay(row);
      if (row.state === 'OFFERED' && row.canConfirm) display.stateLabel = '待会员确认';
      return display;
    });
    this.setData({ page, rows: page === 1 ? rows : this.data.rows.concat(rows), more: result.more });
  },
  switchList(e) {
    if (this.data.busy) return;
    this.setData({ closed: e.currentTarget.dataset.list === 'closed', active: null, rows: [], more: false });
    return this.load();
  },
  loadMore() { if (this.data.more) return u.run(this, () => this.fetchRows(this.data.page + 1)); },
  openOffer(e) {
    const row = this.data.rows.find(item => String(item.id) === String(e.currentTarget.dataset.id));
    if (!row || this.data.closed) return;
    return u.run(this, async () => {
      const options = await u.api.get('/admin/schedules/options');
      const courses = options.courses.filter(course => course.type === 'PRIVATE');
      this.setData({ courses, coaches: options.coaches, classrooms: options.classrooms, qualifications: options.qualifications, active: row });
      const preference = row.preferences.find(item => item.date >= u.date());
      const offer = row.offer;
      this.setForm({
        courseId: offer?.courseId || courses[0]?.id || '',
        coachId: offer?.coachId || row.requestedCoachId || '',
        classroomId: offer?.classroomId || options.classrooms[0]?.id || '',
        courseDate: offer?.courseDate || preference?.date || u.date(),
        startTime: offer?.startTime?.slice(0, 5) || suggestedStarts[preference?.period] || '09:00',
        note: row.note || ''
      });
    });
  },
  setForm(form) {
    const selectedCourse = this.data.courses.find(course => String(course.id) === String(form.courseId));
    const coachIds = new Set(this.data.qualifications.filter(row => String(row.courseId) === String(form.courseId)).map(row => String(row.coachId)));
    const coaches = this.data.coaches.filter(coach => coachIds.has(String(coach.id)));
    if (!coaches.some(coach => String(coach.id) === String(form.coachId))) form.coachId = '';
    const options = rows => rows.map(row => u.option(row.id, row.name));
    this.setData({
      form, endsAt: endTime(form.startTime, selectedCourse?.durationMinutes),
      fields: [
        { key: 'courseId', label: '私教课程', type: 'select', options: options(this.data.courses) },
        { key: 'coachId', label: '授课教练', type: 'select', options: options(coaches), hint: coaches.length ? '' : '当前课程暂无具备授课资格的教练' },
        { key: 'classroomId', label: '教室', type: 'select', options: options(this.data.classrooms) },
        { key: 'courseDate', label: '上课日期', type: 'date' },
        { key: 'startTime', label: '开始时间', type: 'time' },
        { key: 'note', label: '给会员的备注（选填）', type: 'textarea', maxlength: 200 }
      ]
    });
  },
  change(e) {
    const { key, value } = e.detail;
    this.setForm(Object.assign({}, this.data.form, { [key]: value }));
  },
  closeForm() { if (!this.data.busy) this.setData({ active: null, error: '' }); },
  submit() {
    const { active, form, endsAt } = this.data;
    if (!active) return;
    return u.run(this, async () => {
      if (!form.courseId || !form.coachId || !form.classroomId || !endsAt || !futureStart(form.courseDate, form.startTime)) {
        throw new Error('请选择课程、教练、教室和未来的上课时间');
      }
      await u.api.post(path + '/' + active.id + '/offer', Object.assign({}, form, { version: active.version, endTime: endsAt }));
      this.setData({ active: null });
      await this.fetchRows(1);
      wx.showToast({ title: '已发送给会员', icon: 'success' });
    });
  },
  decline(e) {
    const row = this.data.rows.find(item => String(item.id) === String(e.currentTarget.dataset.id));
    if (!row || this.data.closed) return;
    return u.run(this, async () => {
      const note = await u.reason('暂不能安排私教', '回复将显示给会员。');
      if (note == null) return;
      if (note.length > 200) throw new Error('回复不能超过 200 字');
      await u.api.post(path + '/' + row.id + '/decline', { note, version: row.version });
      this.setData({ active: null });
      await this.fetchRows(1);
      u.success();
    });
  }
});
