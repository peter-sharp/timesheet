// Snow backdrop while tracking time. Look and motion are checked in the browser: e2e/focus-snow.spec.cjs
const appContext = document.querySelector('app-context');

TestRunner.test('focus-snow: active only while tracking and enabled in settings', async () => {
  await import('../components/focus-snow.js');
  const settings = appContext.settings.value;
  appContext.newEntry.value = {};
  const wrap = document.createElement('div');
  appContext.append(wrap);
  wrap.innerHTML = '<focus-snow></focus-snow>';
  const snow = wrap.firstElementChild;
  const active = () => snow.hasAttribute('data-active');

  TestRunner.assert(!active(), 'idle: off');
  TestRunner.assertEquals(snow.children.length, 0, 'no flakes until first needed');
  appContext.newEntry.value = { task: 'A', start: new Date() };
  TestRunner.assert(active(), 'tracking: on by default');
  const count = snow.children.length;
  TestRunner.assert(count > 0, 'flakes created');
  appContext.settings.value = { ...settings, snowEffect: false };
  TestRunner.assert(!active(), 'setting off');
  appContext.settings.value = { ...settings, snowEffect: true };
  TestRunner.assert(active(), 'setting on');
  TestRunner.assertEquals(snow.children.length, count, 'flakes reused');
  appContext.newEntry.value = {};
  TestRunner.assert(!active(), 'stopped: off');
  appContext.settings.value = settings;
  wrap.remove();
});

TestRunner.test('settings: snow checkbox defaults on and saves a boolean', async () => {
  global.HTMLButtonElement ??= window.HTMLButtonElement;
  await import('../settings-form.js');
  const settings = appContext.settings.value;
  const wrap = document.createElement('div');
  appContext.append(wrap);
  wrap.innerHTML = '<settings-form></settings-form>';
  const form = wrap.querySelector('form');
  const save = () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  TestRunner.assertEquals(form.elements.snowEffect.checked, true, 'on when never set');
  form.elements.snowEffect.checked = false;
  save();
  TestRunner.assertEquals(appContext.settings.value.snowEffect, false);
  TestRunner.assertEquals(form.elements.snowEffect.checked, false, 'stays off after save');
  form.elements.snowEffect.checked = true;
  save();
  TestRunner.assertEquals(appContext.settings.value.snowEffect, true);
  appContext.settings.value = settings;
  wrap.remove();
});
