// Walks through the whole prototype in a browser: every tab, a planned ride with the meet-up, and sign-up.
// Run:  NODE_PATH=$(npm root -g) node prototype/test.js   (needs Playwright)
const { chromium } = require('playwright');
const assert = require('assert');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  const txt = async sel => (await p.textContent(sel)).replace(/\s+/g, ' ').trim();
  // Existing user: every tab
  await p.goto('' + require('url').pathToFileURL(__dirname).href + '/index.html');
  // Opens on Rides: best match first, people you can swipe through, then rows that open. No Map tab.
  assert.match(await txt('main'), /Your best match today.*On your ride.*Waved at you.*A bit earlier or later/);
  assert.strictEqual((await p.$$('.tab')).length, 4, 'four tabs: Rides, Chats, Met, Me');
  assert.ok(!(await p.$('[data-tab="0"]')), 'no Map tab');
  const best1 = await txt('.best-name');
  await p.click('[data-skipbest]'); const best2 = await txt('.best-name');
  assert.notStrictEqual(best1, best2, 'Skip shows the next best match');
  const bestName = await p.evaluate(() => document.querySelector('.best [data-wave]').dataset.wave);
  await p.click('.best [data-wave]'); assert.ok(await p.evaluate(n => state.waves[n] === 'sent', bestName), 'wave from the best match card');
  assert.ok(!(await txt('.best-name')).startsWith(bestName.split(' ')[0] + ','), 'someone you waved at is not shown as best match again');
  assert.ok((await p.$$('.rail-card')).length >= 3, 'people on your ride in a sideways row');
  await p.click('[data-sec="waved"]'); assert.ok(await p.$('.fold.waved.open.anim'), 'Waved at you opens with animation');
  assert.match(await txt('.fold.waved'), /Wave back/);
  await p.click('.rides-all'); assert.ok((await p.$$('.ride-list .card')).length >= 3, 'See all shows everyone on your ride');
  await p.click('[data-tab="12"]'); assert.match(await txt('main'), /Met before/);
  await p.click('[data-chat]'); await p.fill('.composer input', 'hello'); await p.click('.send-btn');
  await p.waitForTimeout(1900); assert.ok((await p.$$('.bubble')).length >= 3, 'message sent and replied');
  await p.click('[data-tab="8"]'); assert.match(await txt('main'), /rides/);
  await p.click('[data-mfold="friends"]'); assert.match(await txt('main'), /Zhi Hao/);
  await p.click('[data-tab="10"]'); assert.match(await txt('.stats'), /rides.*friends.*on your ride/);
  await p.click('.set-row[data-go="2"]'); assert.match(await txt('main'), /What do you like talking about/);
  // Tab bubble sits in the current tab
  await p.click('[data-tab="4"]'); assert.ok(await p.$('.tab[aria-current="page"] .tab-bubble'));
  // Book a ride, then live through it: the night before, the morning, walking, meeting, riding, ride over
  const name = await p.evaluate(() => { const m = findMatches(state.commute).out[0]; state.waves[m.p.n] = 'mutual'; state.planFor = m.p.n; state.plan = null; go(5); return m.p.n; });
  const first = new RegExp(name.split(' ')[0]);
  await p.fill('#spot', 'Blue cap'); await p.click('[data-confirm]');
  assert.match(await txt('.ticket'), first);
  assert.ok(!(await p.$('[data-startride]')), 'no start button on the ticket');
  await p.click('[data-tab="4"]'); assert.match(await txt('.next-ride'), first);
  await p.click('.next-ride'); await p.click('[data-stage="eve"]');
  assert.match(await txt('.ride-card'), /Tomorrow/);
  await p.click('[data-ticket]'); await p.click('[data-stage="today"]');
  assert.match(await txt('.ride-card'), /Today/);
  await p.click('[data-startride]');
  for (let k = 0; k < 40 && !(await p.$('[data-navmet]')); k++) await p.waitForTimeout(300);
  await p.click('[data-navmet]'); await p.waitForTimeout(2200);
  for (let k = 0; k < 80 && (await p.evaluate(() => state.step)) !== 6; k++) await p.waitForTimeout(300);
  assert.match(await txt('main'), /Ride over/);
  await p.click('[data-fb="rate"][data-val="great"]'); await p.click('[data-submit]');
  assert.equal(await p.evaluate(() => state.booked), null, 'the ride is done');
  // New user: sign-up ends in a full demo
  await p.goto('' + require('url').pathToFileURL(__dirname).href + '/new-user.html');
  // The story: tap answers, see what the commute adds up to, hold to commit
  assert.match(await txt('main'), /Made for NYJC Orientation/);
  await p.click('[data-sgo="51"]');
  assert.match(await txt('main'), /train ride to NYJC/, 'everyone is a JC1 at orientation, so the story starts at the train ride');
  await p.click('[data-sgo="52"]'); await p.click('[data-val="phone"]'); await p.click('[data-sgo="53"]');
  await p.click('[data-val="never"]'); await p.click('[data-sgo="54"]');
  for (const n of [55, 56]) await p.click(`[data-sgo="${n}"]`);
  assert.match(await txt('main'), /hours on the train/);
  for (const n of [58, 59, 60, 61]) await p.click(`[data-sgo="${n}"]`);
  await p.click('[data-sgoal="talk"]'); await p.click('[data-sgo="62"]');
  const hb = await (await p.$('#hold-btn')).boundingBox();
  await p.mouse.move(hb.x + 40, hb.y + 40); await p.mouse.down(); await p.waitForTimeout(1900); await p.mouse.up();
  assert.match(await txt('main'), /See you on the train/);
  await p.click('[data-go="29"]');
  // The OG code from your OGL (the demo can't reach Carriage, so any code that looks right will do)
  assert.match(await txt('#app'), /1\/8.*Got your OG code\?/s);
  await p.fill('#ob-ogcode', 'abc'); await p.click('[data-ogcheck]');
  assert.match(await txt('#og-status'), /8-letter code your OGL gave you/);
  await p.fill('#ob-ogcode', 'tpva k7fj'); await p.click('[data-ogcheck]');
  assert.equal(await p.evaluate(() => [state.step, state.profile.ogCode, state.profile.og].join()), '21,TPVAK7FJ,Cosmo OG 3');
  await p.fill('#ob-phone', '91234567'); await p.click('[data-obnext="21"]');
  await p.fill('#ob-otp', '123456'); await p.click('[data-obnext="22"]');
  // NYJC JC1s only: the school is set, a 33-year-old is turned away, a 17-year-old gets in
  assert.match(await txt('.fixed-field'), /Nanyang JC · Cosmo OG 3/);
  await p.fill('#ob-name', 'Issac'); await p.fill('#ob-birthday', '1993-03-14'); await p.dispatchEvent('#ob-birthday', 'change');
  await p.click('[data-obnext="23"]');
  assert.equal(await p.evaluate(() => state.step), 23, 'adults cannot sign up');
  await p.fill('#ob-birthday', `${new Date().getFullYear() - 17}-03-14`); await p.dispatchEvent('#ob-birthday', 'change');
  await p.click('[data-obnext="23"]');
  await p.click('[data-obnext="24"]');
  for (const x of ['K-drama', 'Fitness', 'Reading']) await p.click(`[data-interest="${x}"]`);
  await p.click('[data-obnext="25"]'); await p.click('[data-obnext="26"]'); await p.check('#ob-agree'); await p.click('[data-obnext="27"]'); await p.click('[data-finish]');
  assert.match(await txt('main'), /Waved at you/);
  // The first-time tour lights up each part of Rides, then the tabs
  await p.waitForSelector('.tour-card');
  const seen = [];
  for (let i = 0; i < 10 && await p.$('.tour'); i++) { seen.push(await txt('.tour-card b')); await p.click('[data-tournext]'); }
  assert.deepEqual(seen, ['Welcome to Carriage', 'Your best match today', 'On your ride', 'Waved at you', 'Groups you can join', 'Chats', 'Met', 'Me']);
  assert.equal(await p.evaluate(() => localStorage.getItem('carriage-tour-done')), '1');
  await p.click('[data-tab="10"]'); await p.click('[data-tour]'); await p.waitForSelector('.tour-card');
  await p.click('[data-tourskip]'); assert.equal(await p.$('.tour'), null, 'the tour can be replayed from Me, and skipped');
  // Groups: ask to join, everyone has to say yes; a group can invite you
  assert.equal(await p.$('.group-card'), null, 'groups start folded');
  await p.click('[data-sec="groups"]');
  assert.ok((await p.$$('.group-card')).length >= 2, 'groups you can join are on Rides');
  assert.ok(await p.$('.group-card .house-tag'), 'groups show their houses');
  await p.click('[data-gask]'); await p.waitForSelector('.gsheet');
  assert.match(await txt('.gsheet'), /Everyone in the group has to say yes/);
  await p.click('.gsheet [data-gsend]'); assert.match(await txt('.fold.groups'), /Asked · waiting for \d of \d/);
  await p.waitForFunction(() => state.groups.some(g => g.status === 'joined'), null, { timeout: 15000 });
  await p.waitForSelector('.group-card.joined'); assert.match(await txt('.group-card.joined'), /and you.*You're in/);
  if (await p.$('[data-gaccept]')) { await p.click('[data-gaccept]'); assert.equal((await p.$$('.group-card.joined')).length, 2, 'accepting an invite joins the group'); }
  await p.click('[data-tab="10"]'); assert.match(await txt('main'), /Issac/);
  const ages = await p.evaluate(() => findMatches(state.commute).out.map(m => m.p.a));
  assert.ok(ages.length && ages.every(a => a >= 16 && a <= 18), 'everyone on the ride is a JC student aged 16-18');
  assert.ok(await p.evaluate(() => [...PEOPLE, ...MET].every(x => !/\b(JC2|Sec \d|Poly|ITE|Uni)\b/.test(x.bio))), 'nobody is shown as anything but a JC1');
  assert.equal(await p.evaluate(() => placeName(state.commute.to)), 'Nanyang Junior College', 'the daily commute ends at NYJC');
  assert.deepEqual(await p.evaluate(() => { const { out, outsideWindow } = findMatches(state.commute);
    return [...out, ...outsideWindow].filter(m => { const l = m.o.segs[m.o.segs.length - 1]; return l.offset + l.stops !== m.o.total; }).map(m => m.p.n); }), [],
    'everyone made up rides with you all the way to school, nobody gets off halfway');
  assert.deepEqual(errors, []);
  // Sign up with Singpass: the page runs at its real address, and a pretend helper plays Singpass's part
  const site = 'https://carriage-eob.pages.dev', live = 'https://carriage-live.dg2stn5mgd.workers.dev';
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const sp = await ctx.newPage(); sp.on('pageerror', e => errors.push(e.message));
  const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const dob17 = `${new Date().getFullYear() - 17}-01-02`;
  let answer = 'singpass=h.' + b64u({ sub: 'u-1', name: 'WEI TING LEE', dob: dob17, age: 17, src: 'singpass-staging' }) + '.s';
  await ctx.route(site + '/**', r => {
    const path = new URL(r.request().url()).pathname, file = path === '/new-user' ? 'new-user.html' : path.slice(1);
    try { r.fulfill({ body: require('fs').readFileSync(require('path').join(__dirname, file)), contentType: file.endsWith('.html') ? 'text/html' : undefined }); }
    catch (e) { r.fulfill({ status: 404, body: '' }); }
  });
  // A pretend accounts server (the real one is server/accounts.js)
  const fake = { account: null, sent: [], expireNext: false, rides: [], people: {}, msgs: [], blocked: new Set(), slow: 0, theyWaved: new Set(['r1']), sentTo: new Set(), matched: new Set(), hidden: new Set() };
  const waveState = () => { const at = Math.floor(Date.now() / 1000) - 7200, list = set => [...set].map(id => ({ id, at }));
    return { sent: list(fake.sentTo), matched: list(fake.matched), incoming: list([...fake.theyWaved].filter(id => !fake.sentTo.has(id) && !fake.matched.has(id) && !fake.hidden.has(id))) }; };
  const cors = { 'access-control-allow-origin': site, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS' };
  const meOf = a => ({ id: 'id-1', firstName: a.profile.name, age: 17, dob: dob17, verified: { name: 'WEI TING LEE', by: 'singpass-staging', test: true },
    profile: a.profile, interests: a.interests, prefs: a.prefs, commute: a.commute ? { time: a.commute.time, days: a.commute.days, board: a.commute.board, alight: a.commute.alight, legs: a.commute.legs } : null });
  function accounts(req, u) {
    const say = (status, body) => ({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
    const route = req.method() + ' ' + u.pathname, body = req.postData() ? JSON.parse(req.postData()) : null, auth = req.headers().authorization || '';
    fake.sent.push({ route, body, auth });
    if (req.method() === 'OPTIONS') return { status: 204, headers: cors, body: '' };
    if (route === 'POST /api/code') return body.code === 'TPVAK7FJ' ? say(200, { signupCode: 'TPVAK7FJ', og: 'Cosmo OG 3', school: 'Nanyang JC' })
      : say(404, { error: "That code doesn't work. Check it with your OGL.", code: 'code_unknown' });
    if (route === 'POST /api/account') {
      if (fake.expireNext) { fake.expireNext = false; return say(401, { error: 'Your Singpass sign-up has run out. Please sign up with Singpass again.', code: 'ticket' }); }
      fake.account = body; return say(200, { token: 'tok-1', me: meOf(body), created: true });
    }
    if (route === 'POST /api/signin') return fake.account ? say(200, { token: 'tok-2', me: meOf(fake.account) })
      : say(404, { error: "There's no Carriage account for this Singpass yet. Tap Get started to make one.", code: 'no_account' });
    const signedIn = fake.account && /^Bearer tok-/.test(auth);
    if (!signedIn) return say(401, { error: "You're signed out.", code: 'signed_out' });
    if (route === 'GET /api/me') return say(200, { me: meOf(fake.account) });
    if (route === 'PUT /api/me') { Object.assign(fake.account, body); return say(200, { me: meOf(fake.account) }); }
    if (route === 'POST /api/signout') return say(200, { signedOut: true });
    if (route === 'DELETE /api/me') { fake.account = null; return say(200, { deleted: true }); }
    if (route === 'GET /api/waves') return say(200, waveState());
    if (route === 'GET /api/sync') { const after = Number(u.searchParams.get('after') || 0);
      return say(200, { ...waveState(), rides: fake.rides, people: fake.people, messages: fake.msgs.filter(m => m.id > after) }); }
    if (route === 'GET /api/rides') return say(200, { rides: fake.rides, people: fake.people });
    if (route === 'POST /api/blocks') { fake.blocked.add(body.to); return say(200, { blocked: true }); }
    if (route === 'POST /api/reports') { fake.blocked.add(body.about); return say(200, { reported: true, blocked: true }); }
    if (route === 'POST /api/rides/met') { fake.rides.find(r => r.id === body.id).met.me = true; return say(200, { rides: fake.rides }); }
    if (route === 'POST /api/rides/feedback') { const { id, ...fb } = body; fake.rides.find(r => r.id === id).feedback = fb; return say(200, { rides: fake.rides }); }
    if (route === 'POST /api/rides') {
      fake.rides.push({ id: 'ride-1', with: body.to, planner: true, day: body.day, plan: body.plan, status: 'planned', cancelledBy: null, mine: { spot: body.spot, answers: body.answers }, theirs: null });
      return say(200, { rides: fake.rides });
    }
    if (route === 'POST /api/rides/accept') { Object.assign(fake.rides.find(r => r.id === body.id), { status: 'booked', mine: { spot: body.spot, answers: body.answers } }); return say(200, { rides: fake.rides }); }
    if (route === 'POST /api/rides/cancel') { Object.assign(fake.rides.find(r => r.id === body.id), { status: 'cancelled', cancelledBy: 'me' }); return say(200, { rides: fake.rides }); }
    if (route === 'GET /api/messages') { const after = Number(u.searchParams.get('after') || 0); return say(200, { messages: fake.msgs.filter(m => m.id > after) }); }
    if (route === 'POST /api/messages') { const m = { id: fake.msgs.length + 1, mine: true, with: body.to, text: body.text, at: Math.floor(Date.now() / 1000) }; fake.msgs.push(m); return say(200, { message: m }); }
    if (route === 'POST /api/waves') {
      if (fake.theyWaved.has(body.to)) { fake.matched.add(body.to); fake.sentTo.delete(body.to); return say(200, { status: 'matched', ...waveState() }); }
      fake.sentTo.add(body.to); return say(200, { status: 'sent', ...waveState() });
    }
    if (route === 'POST /api/waves/take-back') { fake.sentTo.delete(body.to); return say(200, waveState()); }
    if (route === 'POST /api/waves/not-now') { fake.hidden.add(body.from); return say(200, waveState()); }
    if (route === 'GET /api/riders') {     // two real students who share the start of your first train: 2 and 25 minutes off
      const l = fake.account.commute.legs[0], k = Math.min(3, l.idx.length);
      const legs = d => [{ line: l.line, idx: l.idx.slice(0, k), times: l.times.slice(0, k).map(t => t + d) }];
      return say(200, { riders: [
        { id: 'r1', name: 'Bea', age: 17, bio: 'Debate club', interests: ['Music'], og: 'Cosmo OG 3', legs: legs(2) },
        { id: 'r2', name: 'Bea', age: 16, bio: 'Plays bass', interests: ['Anime'], og: 'Nexus OG 1', legs: legs(25) }].concat(fake.newRiders || []).filter(r => !fake.blocked.has(r.id)) });
    }
    return say(404, {});
  }
  await ctx.route(live + '/**', r => {
    const u = new URL(r.request().url());
    if (u.pathname.startsWith('/api/') && fake.slow > 0) { fake.slow--; return new Promise(ok => setTimeout(ok, 1200)).then(() => r.fulfill(accounts(r.request(), u)).catch(() => {})); }
    if (u.pathname.startsWith('/api/')) return r.fulfill(accounts(r.request(), u));
    if (u.pathname !== '/auth/start') return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    // (Playwright can't fake a cross-site redirect, so the pretend helper bounces back with a tiny page instead)
    r.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(u.searchParams.get('return') + '#' + answer)})</script>` });
  });
  const startSignup = async () => {
    await sp.goto(site + '/new-user');
    await sp.evaluate(() => { story.mins = 55; Object.assign(state.profile, { ogCode: 'TPVAK7FJ', og: 'Cosmo OG 3' }); state.profile.phone = '91234567'; state.profile.otp = '123456'; state.interests.add('Gaming'); go(23); });
  };
  // On the real website the OG code is checked by Carriage, and the pretend phone steps are skipped
  await sp.goto(site + '/new-user');
  await sp.evaluate(() => go(29));
  assert.match(await sp.textContent('#app'), /1\/6/);
  await sp.fill('#ob-ogcode', 'ZZZZ-2222'); await sp.click('[data-ogcheck]');
  await sp.waitForFunction(() => /doesn't work/.test(document.getElementById('og-status')?.textContent || ''));
  // Weak signal: no answer in time, twice, and it says so instead of "Checking…" for ever
  await sp.evaluate(() => { API_WAIT = 400; });
  fake.slow = 2;
  await sp.fill('#ob-ogcode', 'tpva-k7fj'); await sp.click('[data-ogcheck]');
  await sp.waitForFunction(() => /taking too long/.test(document.getElementById('og-status')?.textContent || ''));
  assert.match(await sp.textContent('[data-ogcheck]'), /Check code/);
  // Slow once, then fine: the second try gets through by itself
  fake.slow = 1;
  await sp.click('[data-ogcheck]');
  await sp.waitForFunction(() => typeof state !== 'undefined' && state.step === 23);
  await sp.evaluate(() => { API_WAIT = 12e3; });
  assert.equal(await sp.evaluate(() => state.profile.og), 'Cosmo OG 3');
  assert.match(await sp.textContent('#app'), /2\/6/);
  assert.match(await sp.textContent('.fixed-field'), /Nanyang JC · Cosmo OG 3/);
  await startSignup();
  assert.ok(await sp.$('.sp-btn'), 'the Singpass button shows on the real website');
  assert.equal(await sp.getAttribute('.sp-btn', 'aria-label'), 'Sign up with Sing-pass', 'an approved Singpass button label');
  assert.match(await sp.textContent('.sp-box'), /fill in your name and date of birth from Myinfo with Singpass\. Carriage then checks your age\./);
  await sp.click('.sp-btn');
  await sp.waitForSelector('.sp-done');
  assert.match(await sp.textContent('.sp-done'), /The following data has been retrieved from Singpass \(test account\)/);
  assert.doesNotMatch(await sp.textContent('#app'), /Verif|Singpass checks/, 'no words that make Singpass sound like it vouches for the student');
  // Singpass's rule: the full name from Myinfo is shown as it came, in its own read-only field
  assert.equal(await sp.textContent('label[for="ob-fullname"]'), 'Full name (from Singpass)');
  assert.equal(await sp.inputValue('#ob-fullname'), 'WEI TING LEE', 'exactly as Singpass sent it');
  assert.ok(await sp.$eval('#ob-fullname', el => el.readOnly), 'the full name can\'t be edited');
  assert.equal(await sp.textContent('label[for="ob-birthday"]'), 'Date of birth (from Singpass)');
  assert.equal(await sp.evaluate(() => location.hash), '', 'the ticket is taken out of the address bar');
  assert.deepEqual(await sp.evaluate(() => [state.step, story.mins, state.profile.phone, state.interests.has('Gaming')]), [23, 55, '91234567', true], 'answers so far survive the trip to Singpass');
  assert.ok(await sp.$eval('#ob-birthday', el => el.disabled && el.value), 'the birthday comes from Singpass and is locked');
  assert.equal(await sp.inputValue('#ob-birthday'), dob17);
  await sp.fill('#ob-name', 'Wei Ting'); await sp.click('[data-obnext="23"]');
  assert.equal(await sp.evaluate(() => state.step), 24, 'a verified 17-year-old carries on');
  // Creating the account saves it to Carriage's database
  const ticket = answer.slice('singpass='.length);
  await sp.click('[data-obnext="24"]');
  for (const x of ['Music', 'Anime']) await sp.click(`[data-interest="${x}"]`);
  await sp.click('[data-obnext="25"]'); await sp.click('[data-obnext="26"]'); await sp.check('#ob-agree');
  fake.expireNext = true;
  await sp.click('[data-obnext="27"]');
  await sp.waitForFunction(() => typeof state !== 'undefined' && state.step === 23);
  assert.equal(await sp.evaluate(() => state.profile.verified), null, 'a Singpass check that ran out has to be done again');
  await sp.click('.sp-btn'); await sp.waitForSelector('.sp-done');
  await sp.evaluate(() => go(27)); await sp.click('[data-obnext="27"]');
  await sp.waitForFunction(() => typeof state !== 'undefined' && state.step === 28);
  const made = fake.sent.find(x => x.route === 'POST /api/account' && fake.account === x.body).body;
  assert.equal(made.ticket, ticket, 'the signed Singpass ticket goes with it');
  assert.equal(made.code, 'TPVAK7FJ', 'and the OG sign-up code');
  assert.equal(made.profile.name, 'Wei Ting');
  assert.equal(made.profile.phone, undefined, 'no phone number');
  assert.ok(made.commute.legs.length && made.commute.board && !JSON.stringify(made.commute).includes('Blk 55'), 'stations and times, never the home address');
  assert.deepEqual(made.interests.sort(), ['Anime', 'Gaming', 'Music']);
  assert.match(await sp.textContent('main'), /Saved to Carriage/);
  assert.equal(await sp.evaluate(() => localStorage.getItem('carriage-account')), 'tok-1');
  await sp.click('[data-finish]');
  await sp.waitForSelector('.tour-card'); await sp.click('[data-tourskip]');
  // A real account sees the real students on its train, and none of the demo's made-up people
  await sp.waitForFunction(() => typeof state !== 'undefined' && (state.riders || []).length === 2);
  assert.match((await sp.textContent('main')).replace(/\s+/g, ' '), /Waved at you ?1 B Bea · Cosmo OG 3 .*A bit earlier or later ?1 B Bea · Nexus OG 1/);
  const card = await sp.evaluate(() => { const d = document.createElement('div'); d.innerHTML = waveCard(findMatches(state.commute).out[0], ''); return d.textContent.replace(/\s+/g, ' '); });
  assert.match(card, /Bea · Cosmo OG 3, 17 ?(Same OG as you)?Debate club .*2 stops together · from Marine Terrace · around \d\d:\d\d Music/);
  assert.doesNotMatch(card, /undefined|NaN/);
  assert.match(card, /Same OG as you/, 'Bea is in your OG');
  assert.ok(fake.sent.some(x => x.route === 'POST /api/account' && x.body.code === 'TPVAK7FJ'), 'the OG code goes with the new account');
  const solo = await sp.evaluate(() => { const d = document.createElement('div'); d.innerHTML = whoRow({ n: 'Kai', a: 17, og: 'Nexus OG 1', bio: '' }); return d.textContent.replace(/\s+/g, ' ').trim(); });
  assert.match(solo, /^K Kai, 17 ?Nexus OG 1$/, 'a rider shows their OG');
  // Nobody on your train yet: every tab says so kindly
  const empty = await sp.evaluate(() => { const keep = { riders: state.riders, incoming: state.incoming, waves: state.waves };
    Object.assign(state, { riders: [], incoming: {}, waves: {} });
    const out = [4, 8, 12].map(n => { const d = document.createElement('div'); d.innerHTML = screens[n](); return d.querySelector('.empty-card h3')?.textContent; });
    Object.assign(state, keep); return out; });
  assert.deepEqual(empty, ['Nobody from NYJC on your train yet', 'No rides yet', 'No chats yet']);
  // Waves go through the server: Bea (Cosmo OG 3) already waved at you
  const bea1 = 'Bea · Cosmo OG 3', bea2 = 'Bea · Nexus OG 1';
  const tap = data => sp.evaluate(d => { const b = document.createElement('button'); Object.assign(b.dataset, d); document.getElementById('app').appendChild(b); b.click(); b.remove(); }, data);
  const toastSays = re => sp.waitForFunction(src => new RegExp(src).test(document.getElementById('toast')?.textContent || ''), re.source);
  await sp.waitForFunction(n => typeof state !== 'undefined' && /today|yesterday/.test(state.incoming[n] || ''), bea1);
  assert.deepEqual(await sp.evaluate(() => wavedAtMe().map(m => m.p.n)), [bea1]);
  await tap({ notnow: bea1 }); await toastSays(/won't be told/);
  assert.ok(fake.sent.some(x => x.route === 'POST /api/waves/not-now' && x.body.from === 'r1'), '"Not now" is saved');
  assert.deepEqual(await sp.evaluate(() => wavedAtMe().length), 0);
  await tap({ wave: bea2 }); await toastSays(/Wave sent/);
  assert.equal(await sp.evaluate(n => state.waves[n], bea2), 'sent');
  await tap({ unwave: bea2 }); await toastSays(/taken back/);
  assert.equal(await sp.evaluate(n => state.waves[n], bea2), undefined);
  assert.ok(fake.sent.some(x => x.route === 'POST /api/waves/take-back' && x.body.to === 'r2'));
  await tap({ wave: bea2 }); await toastSays(/Wave sent/);
  // The other Bea waves back on her phone: the next check finds the match
  fake.theyWaved.add('r2'); fake.matched.add('r2'); fake.sentTo.delete('r2');
  await sp.evaluate(() => loadWaves()); await toastSays(/Bea · Nexus OG 1 waved back/);
  assert.equal(await sp.evaluate(n => state.waves[n], bea2), 'mutual');
  // Changing your mind about the first Bea: waving back makes a match
  await tap({ waveback: bea1 }); await toastSays(/You both waved/);
  assert.equal(await sp.evaluate(n => state.waves[n], bea1), 'mutual');
  assert.ok(fake.sent.filter(x => x.route.startsWith('POST /api/waves')).every(x => x.auth === 'Bearer tok-1'), 'signed in every time');
  // Planning a ride with a real match: the day is a real date you ride, and the plan goes to the server
  await tap({ plan: bea1 });
  assert.deepEqual(await sp.evaluate(() => [state.spot, state.questions.size]), ['', 0], "a real account doesn't start with the demo person's answers");
  await tap({ confirm: '' }); await toastSays(/Add how Bea · Cosmo OG 3 can spot you/);
  await sp.fill('#spot', 'Red bag, by the door');
  await tap({ q: 'Song on repeat?' }); await sp.fill('#ans-0', 'Golden Hour');
  const day = await sp.evaluate(() => [state.dayDate, state.day]);
  assert.ok(day[0] > new Date().toISOString().slice(0, 10) || day[1] === 'Tomorrow', 'a day after today: ' + day);
  // Her usual train is 2 minutes after yours: you pick whose, and that's the time in the plan
  const times = await sp.evaluate(n => { const o = findPerson(n).o; return { mine: o.yourAt, hers: o.theirAt }; }, bea1);
  assert.equal(times.hers - times.mine, 2);
  assert.match(await sp.textContent('main'), /Whose train\?.*Yours · \d\d:\d\d.*Bea · Cosmo OG 3's · \d\d:\d\d/s);
  await tap({ train: 'theirs' });
  await tap({ confirm: '' }); await toastSays(/Plan sent to Bea · Cosmo OG 3/);
  const planned = fake.sent.find(x => x.route === 'POST /api/rides').body;
  assert.equal(planned.plan.at, times.hers, 'the plan has the train you picked');
  const fmtT = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  assert.match(await sp.textContent('.ticket'), new RegExp(fmtT(times.hers) + ' at'), 'your ticket shows that train: ' + await sp.textContent('.ticket') + ' want ' + fmtT(times.hers));
  assert.match(await sp.textContent('main'), /2 min later than yours. Leave home by/);
  assert.equal(planned.to, 'r1');
  assert.equal(planned.day, day[0]);
  assert.ok(planned.plan.line && planned.plan.start && Number.isInteger(planned.plan.at), JSON.stringify(planned));
  assert.deepEqual([planned.spot, planned.answers], ['Red bag, by the door', { 'Song on repeat?': 'Golden Hour' }]);
  assert.equal(await sp.evaluate(() => localStorage.getItem('carriage-spot')), 'Red bag, by the door', 'remembered for next time');
  assert.match(await sp.textContent('main'), /Waiting for Bea · Cosmo OG 3 to accept/);
  assert.deepEqual(await sp.evaluate(() => [state.booked.n, state.booked.id]), [bea1, 'ride-1']);
  // A quick message goes through the server; free text isn't offered before you've met
  await tap({ qmsg: "I'm on the train" }); await toastSays(/Sent to Bea · Cosmo OG 3/);
  assert.deepEqual(fake.sent.filter(x => x.route === 'POST /api/messages').map(x => [x.body.to, x.body.text]), [['r1', "I'm on the train"]]);
  assert.deepEqual(await sp.evaluate(n => state.chats[n].map(x => [x.me, x.text, x.id]), bea1), [[true, "I'm on the train", 1]]);
  // Bea accepts on her phone: the next check shows it, with her answers
  Object.assign(fake.rides[0], { status: 'booked', theirs: { spot: 'Blue cap, by the door', answers: { 'Song on repeat?': 'Espresso' } } });
  await sp.evaluate(() => loadRides()); await toastSays(/accepted your ride plan/);
  const booked = await sp.textContent('main');
  assert.match(booked, /Bea · Cosmo OG 3 accepted/); assert.match(booked, /Blue cap, by the door/); assert.match(booked, /Espresso/);
  // Her reply: counted as unread until you open the chat
  fake.msgs.push({ id: 2, mine: false, with: 'r1', text: 'See you soon!', at: Math.floor(Date.now() / 1000) });
  await sp.evaluate(() => loadMessages()); await toastSays(/Bea · Cosmo OG 3: See you soon!/);
  assert.equal(await sp.evaluate(n => state.unread[n], bea1), 1);
  await tap({ chat: bea1 });
  assert.equal(await sp.evaluate(n => state.unread[n], bea1), undefined);
  assert.deepEqual(JSON.parse(await sp.evaluate(() => localStorage.getItem('carriage-read'))), { r1: 2 });
  const thread = await sp.textContent('#thread');
  assert.ok(thread.indexOf("I'm on the train") < thread.indexOf('See you soon!'), 'in order');
  assert.ok(await sp.$('[data-qmsg]') && !(await sp.$('#chatmsg')), 'quick messages only, no free chat yet');
  // The other Bea sends you a plan: you see it and accept with your own answers
  fake.rides.push({ id: 'ride-2', with: 'r2', planner: false, day: fake.rides[0].day, status: 'planned', cancelledBy: null, mine: null,
    plan: { ...fake.rides[0].plan, car: 2, at: times.mine + 25 }, theirs: { spot: 'Green jacket', answers: {} } });
  await sp.evaluate(() => loadRides()); await toastSays(/Bea · Nexus OG 1 planned a ride with you/);
  await tap({ plan: bea2 });
  const invite = await sp.textContent('main');
  assert.match(invite, /Bea · Nexus OG 1 planned a ride with you/); assert.match(invite, /Carriage 2/); assert.match(invite, /Green jacket/);
  // She planned her own train, 25 minutes after yours: you see her time, and when to leave home for it
  const leave = await sp.evaluate(() => state.commute.time);
  assert.match(invite, new RegExp(fmtT(times.mine + 25) + ' at'), "the plan's time, the same on both phones");
  assert.match(invite, new RegExp("25 min later than yours. Leave home by " + fmtT((Number(leave.slice(0, 2)) * 60 + Number(leave.slice(3))) + 25)));
  await tap({ acceptplan: '' }); await toastSays(/Ride booked with Bea · Nexus OG 1/);
  assert.match(await sp.textContent('.ticket'), /Carriage 2/, "the ticket shows the plan's carriage");
  assert.equal(fake.sent.find(x => x.route === 'POST /api/rides/accept').body.id, 'ride-2');
  // Cancelling your plan with the first Bea: the other ride is now the next one
  await tap({ plan: bea1 }); await tap({ cancelplan: '' }); await toastSays(/Plan cancelled/);
  assert.equal(fake.sent.find(x => x.route === 'POST /api/rides/cancel').body.id, 'ride-1');
  assert.equal(await sp.evaluate(() => state.booked && state.booked.n), bea2);
  // The other Bea can't make it: you're told, and nothing's booked
  Object.assign(fake.rides[1], { status: 'cancelled', cancelledBy: 'them' });
  await sp.evaluate(() => loadRides()); await toastSays(/can't make the ride/);
  assert.equal(await sp.evaluate(() => state.booked), null);
  await tap({ tab: '4' });
  const real = await sp.evaluate(() => { const f = findMatches(state.commute);
    const madeUp = o => Object.keys(o).filter(n => !state.riders.some(r => r.n === n)).length;
    return { out: f.out.map(m => m.p.n), later: f.outsideWindow.map(m => m.p.n), incoming: madeUp(state.incoming), chats: madeUp(state.chats), waves: madeUp(state.waves), met: metList().length }; });
  assert.deepEqual(real, { out: ['Bea · Cosmo OG 3'], later: ['Bea · Nexus OG 1'], incoming: 0, chats: 0, waves: 0, met: 0 }, 'two Beas told apart by their OG; no made-up waves, chats or rides');
  assert.ok(fake.sent.some(x => x.route === 'GET /api/riders' && x.auth === 'Bearer tok-1'), 'asked the server, signed in');
  // Ride day with the first Bea: walk there, both tap "We've met", ride, part
  const today = await sp.evaluate(() => sgDate());
  fake.rides.push({ id: 'ride-3', with: 'r1', planner: true, day: today, status: 'booked', cancelledBy: null, plan: { ...fake.rides[0].plan, car: 4 },
    mine: { spot: 'Red bag', answers: {} }, theirs: { spot: 'Blue cap', answers: {} }, met: { me: false, them: false }, feedback: null, outcome: null });
  await sp.evaluate(() => loadRides());
  await sp.waitForFunction(n => state.booked && state.booked.n === n && state.booked.stage === 'today', bea1);
  await tap({ startride: '' });
  await sp.waitForFunction(() => state.step === 30 && state.navi && state.navi.p.real, null, { timeout: 15000 });
  await sp.evaluate(() => { state.navi.phase = 'meeting'; updateNavUI(); });
  await sp.click('[data-navmet]');
  await sp.waitForFunction(() => state.navi.phase === 'confirming' && !!document.querySelector('[data-navtogether]'));
  assert.equal(fake.sent.filter(x => x.route === 'POST /api/rides/met').pop().body.id, 'ride-3');
  fake.rides[2].met.them = true;
  await sp.evaluate(() => loadRides()); await toastSays(/You both confirmed/);
  assert.equal(await sp.evaluate(() => state.navi.phase), 'together');
  assert.equal(await sp.evaluate(n => (state.chats[n] || []).filter(x => !x.me && !x.id).length, bea1), 0, "no made-up messages from a real person");
  await sp.click('[data-navsplit]');
  await sp.waitForFunction(() => state.step === 6);
  assert.deepEqual(await sp.evaluate(() => [state.fbRide, JSON.parse(localStorage.getItem('carriage-over'))]), ['ride-3', ['ride-3']]);
  // The private feedback: sharing needs a contact
  for (const [fb, val] of [['rate', 'great'], ['again', 'yes'], ['share', 'yes']]) await tap({ fb, val });
  await tap({ submit: '' }); await toastSays(/Add your Telegram so Bea · Cosmo OG 3 can find you/);
  await sp.fill('#handle', '@weiting');
  await tap({ submit: '' });
  await sp.waitForFunction(() => state.step === 7);
  assert.deepEqual(fake.sent.filter(x => x.route === 'POST /api/rides/feedback').pop().body, { id: 'ride-3', rate: 'great', again: 'yes', share: 'yes', ctype: 'Telegram', handle: '@weiting' });
  assert.match(await sp.textContent('main'), /We'll tell you if Bea · Cosmo OG 3 says yes too/);
  assert.equal(await sp.evaluate(() => state.booked), null, 'the ride is over: not on the home screen any more');
  assert.deepEqual(await sp.evaluate(n => [metPerson(n).status, canChat(n), newFb().handle], bea1), ['waiting', false, '@weiting']);
  // Bea said yes to both: friends, her contact, free chat
  fake.rides[2].outcome = { again: true, friends: true, contact: { type: 'Instagram', handle: 'bea.k' } };
  await sp.evaluate(() => loadRides()); await toastSays(/You and Bea · Cosmo OG 3 are now friends/);
  assert.match(await sp.textContent('main'), /You and Bea · Cosmo OG 3 are now friends.*Instagram bea\.k.*got your Telegram: @weiting/s);
  assert.deepEqual(await sp.evaluate(n => { const m = metPerson(n); return [m.status, m.ctype, m.handle, canChat(n)]; }, bea1), ['friends', 'Instagram', 'bea.k', true]);
  await tap({ tab: '8' }); await tap({ mfold: 'friends' });
  assert.match(await sp.textContent('main'), /1 ride · 1 friend.*Instagram bea\.k/s);
  await tap({ chat: bea1 });
  await sp.fill('#chatmsg', 'That was fun! Same train tomorrow?');
  await sp.click('[data-send]');
  await sp.waitForFunction(() => (state.chats[state.chatWith] || []).some(x => x.text === 'That was fun! Same train tomorrow?' && x.id));
  assert.equal(fake.sent.filter(x => x.route === 'POST /api/messages').pop().body.text, 'That was fun! Same train tomorrow?');
  // A friend who's no longer on your train still shows up, from the ride
  const gone = await sp.evaluate(() => { state.riders = state.riders.filter(r => r.id !== 'r1');
    applyRides(state.realRides, true, { r1: { name: 'Bea', age: 17, bio: '', interests: [], og: 'Cosmo OG 3' } });
    const m = metPerson('Bea'); return [m.status, m.onTrain, canChat('Bea')]; });
  assert.deepEqual(gone, ['friends', false, true]);
  await sp.evaluate(() => loadRiders());
  await sp.waitForFunction(n => metPerson(n) && metPerson(n).onTrain, bea1);
  // Reporting the other Bea: pick what happened; "Something else" needs a few words
  await tap({ safety: bea2 });
  await sp.waitForFunction(() => state.step === 15);
  assert.equal(await sp.isDisabled('[data-report]'), true, 'pick a reason first');
  await tap({ reason: 'Something else' }); await tap({ report: '' }); await toastSays(/Tell us what happened/);
  await sp.fill('#rdetails', 'Said mean things about my school');
  await tap({ report: '' }); await toastSays(/Report sent. Thanks for telling us. Bea · Nexus OG 1 is blocked/);
  assert.deepEqual(fake.sent.filter(x => x.route === 'POST /api/reports').pop().body, { about: 'r2', reason: 'Something else', details: 'Said mean things about my school' });
  await sp.waitForFunction(() => state.step === 4 && state.riders.length === 1);
  // With one Bea left, she's just "Bea". Blocking her from your chat: it asks once more, then she's gone from Met and Chats
  assert.equal(await sp.evaluate(() => state.riders[0].n), 'Bea');
  await tap({ chat: 'Bea' });
  await sp.click('[data-safety]');
  await sp.waitForFunction(() => state.step === 15);
  await sp.click('[data-block]');
  assert.match(await sp.textContent('[data-block]'), /Yes, block Bea/);
  assert.equal(fake.sent.some(x => x.route === 'POST /api/blocks'), false, 'not until you tap again');
  await sp.click('[data-block]'); await toastSays(/^Bea is blocked/);
  assert.equal(fake.sent.filter(x => x.route === 'POST /api/blocks').pop().body.to, 'r1');
  assert.deepEqual(await sp.evaluate(() => [metList().length, canChat('Bea'), !!state.chats.Bea, state.riders.length]), [0, false, false, 0]);
  // Someone signs up after your list loaded and waves: it shows within seconds, no refresh needed
  const l0 = fake.account.commute.legs[0], k0 = Math.min(3, l0.idx.length);
  fake.newRiders = [{ id: 'r3', name: 'Emily', age: 17, bio: '', interests: [], og: 'OG Test', legs: [{ line: l0.line, idx: l0.idx.slice(0, k0), times: l0.times.slice(0, k0) }] }];
  fake.theyWaved.add('r3');
  await sp.evaluate(() => { syncAt = 0; });     // the next check is due now (it runs by itself every few seconds)
  await toastSays(/Emily waved at you/);
  assert.deepEqual(await sp.evaluate(() => wavedAtMe().map(m => m.p.n)), ['Emily']);
  assert.ok(fake.sent.some(x => x.route === 'GET /api/sync'), 'one call for waves, rides and messages');
  await sp.click('[data-tab="10"]');
  assert.match(await sp.textContent('.account-card'), /Name and date of birth retrieved from Singpass \(test account\).*Wei Ting Lee, 17/s);
  // Changes are saved a moment later
  await sp.evaluate(() => { state.interests.add('Cars'); render(); });
  await sp.waitForTimeout(1900);
  const put = fake.sent.filter(x => x.route === 'PUT /api/me').pop();
  assert.ok(put && put.body.interests.includes('Cars') && put.auth === 'Bearer tok-1', 'the change was saved, signed in');
  // Opening the app again brings the account back, with the home address kept on this phone
  await sp.goto(site + '/new-user');
  await sp.waitForFunction(() => typeof state !== 'undefined' && state.step === 4);
  assert.deepEqual(await sp.evaluate(() => [state.profile.name, state.interests.has('Cars'), state.commute.from.includes('Blk 55')]), ['Wei Ting', true, true]);
  // Signing out, then back in with Singpass
  await sp.click('[data-tab="10"]'); await sp.click('[data-signout]');
  await sp.waitForFunction(() => typeof state !== 'undefined' && state.step === 20 && !localStorage.getItem('carriage-account'));
  await sp.click('[data-existing]');
  await sp.waitForFunction(() => typeof state !== 'undefined' && state.step === 4);
  assert.equal(await sp.evaluate(() => localStorage.getItem('carriage-account')), 'tok-2');
  assert.match(await sp.textContent('#toast'), /Welcome back, Wei Ting/);
  assert.ok(fake.sent.some(x => x.route === 'POST /api/signin' && x.body.ticket === ticket));
  // Deleting the account
  sp.on('dialog', d => d.accept());
  await sp.click('[data-tab="10"]'); await sp.click('[data-deleteacct]');
  await sp.waitForFunction(() => typeof state !== 'undefined' && state.step === 20 && !localStorage.getItem('carriage-account') && !localStorage.getItem('carriage-commute'));
  assert.equal(fake.account, null, 'the account is gone from the server');
  // Signing in without an account says so
  await sp.click('[data-existing]');
  await sp.waitForFunction(() => /no Carriage account/.test(document.getElementById('toast')?.textContent || ''));
  assert.equal(await sp.evaluate(() => state.step), 20);
  // Too old for Carriage: turned away, and typing another birthday doesn't get round it
  answer = 'singpass-error=age';
  await startSignup();
  await sp.click('.sp-btn');
  await sp.waitForSelector('.sp-err');
  assert.match(await sp.textContent('.sp-err'), /not 16 to 18/);
  await sp.fill('#ob-name', 'Kai Xin'); await sp.fill('#ob-birthday', dob17); await sp.dispatchEvent('#ob-birthday', 'change');
  await sp.click('[data-obnext="23"]');
  assert.equal(await sp.evaluate(() => state.step), 23, 'Singpass said no, so a typed birthday is not enough');
  answer = 'singpass-error=cancelled';
  await startSignup();
  await sp.click('.sp-btn');
  await sp.waitForSelector('.sp-err');
  assert.match(await sp.textContent('.sp-err'), /cancelled/);
  assert.deepEqual(errors, []);
  // The public demo (demo.html): the whole sign-up for anyone, no Singpass, no phone number, never touches accounts,
  // even on a phone that's signed in to a real account
  const dctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const dp = await dctx.newPage(); dp.on('pageerror', e => errors.push(e.message));
  const apiCalls = [];
  await dctx.route(site + '/**', r => {
    const file = new URL(r.request().url()).pathname.slice(1) || 'index.html';
    try { r.fulfill({ body: require('fs').readFileSync(require('path').join(__dirname, file)), contentType: file.endsWith('.html') ? 'text/html' : undefined }); }
    catch (e) { r.fulfill({ status: 404, body: '' }); }
  });
  await dctx.route(live + '/**', r => { const u = new URL(r.request().url()); if (/^\/(api|auth)\//.test(u.pathname)) apiCalls.push(u.pathname); r.fulfill({ status: 404, body: '{}' }); });
  await dctx.route(/onemap|arrivelah|datamall/, r => r.abort());
  await dp.goto(site + '/index.html'); await dp.evaluate(() => localStorage.setItem('carriage-account', 'tok-real'));
  await dp.goto(site + '/demo.html');
  const dtxt = async sel => (await dp.textContent(sel)).replace(/\s+/g, ' ').trim();
  await dp.click('[data-sgo="51"]'); await dp.click('[data-sgo="52"]'); await dp.click('[data-val="phone"]'); await dp.click('[data-sgo="53"]');
  await dp.click('[data-val="never"]'); await dp.click('[data-sgo="54"]');
  for (const n of [55, 56, 58, 59, 60, 61]) await dp.click(`[data-sgo="${n}"]`);
  await dp.click('[data-sgoal="talk"]'); await dp.click('[data-sgo="62"]');
  const dhb = await (await dp.$('#hold-btn')).boundingBox();
  await dp.mouse.move(dhb.x + 40, dhb.y + 40); await dp.mouse.down(); await dp.waitForTimeout(1900); await dp.mouse.up();
  await dp.click('[data-go="29"]');
  await dp.fill('#ob-ogcode', 'abcd 2345'); await dp.click('[data-ogcheck]');
  assert.equal(await dp.evaluate(() => state.step), 23, 'any code that looks right, and no phone number step');
  assert.match(await dtxt('main'), /skipped in this demo/); assert.equal(await dp.$('[data-singpass]'), null, 'no Singpass button');
  await dp.fill('#ob-name', 'Alex'); await dp.fill('#ob-birthday', `${new Date().getFullYear() - 17}-03-14`); await dp.dispatchEvent('#ob-birthday', 'change');
  await dp.click('[data-obnext="23"]'); await dp.click('[data-obnext="24"]');
  for (const x of ['Music', 'Gaming', 'Food']) await dp.click(`[data-interest="${x}"]`);
  await dp.click('[data-obnext="25"]'); await dp.click('[data-obnext="26"]'); await dp.check('#ob-agree'); await dp.click('[data-obnext="27"]'); await dp.click('[data-finish]');
  await dp.waitForSelector('.tour-card'); await dp.click('[data-tourskip]');
  assert.match(await dtxt('main'), /Your best match today.*On your ride.*Waved at you.*Groups you can join/);
  assert.match(await dtxt('.banner'), /Everyone in it is made up and nothing is saved/);
  assert.deepEqual(apiCalls, [], 'the demo never calls the accounts server');
  assert.equal(await dp.evaluate(() => localStorage.getItem('carriage-account')), 'tok-real', 'and leaves a real sign-in alone');
  // In the demo you set off between 7 and 8am
  await dp.evaluate(() => go(1));
  assert.equal(await dp.getAttribute('#time', 'min'), '07:00'); assert.equal(await dp.getAttribute('#time', 'max'), '08:00');
  assert.match(await dtxt('main'), /pick a time between 7 and 8am/);
  await dp.fill('#time', '09:15'); await dp.dispatchEvent('#time', 'change');
  assert.equal(await dp.evaluate(() => state.commute.time), '08:00', 'a time after 8am becomes 8am');
  await dp.fill('#time', '06:20'); await dp.dispatchEvent('#time', 'change');
  assert.equal(await dp.evaluate(() => state.commute.time), '07:00', 'and before 7am becomes 7am');
  // The same crowd of made-up riders whatever station and time you try, and the same answer whatever you looked at first
  const spread = await dp.evaluate(() => {
    const count = (from, time) => findMatches({ from, to: SCHOOL, time, via: 'mrt' }).out.length;
    const first = count('Tampines', '07:30'), counts = [];
    for (const from of STATION_NAMES.filter((_, i) => i % 9 === 0)) for (const time of ['07:00', '07:20', '07:40', '08:00']) if (myRoute({ from, to: SCHOOL, time, via: 'mrt' })) counts.push(count(from, time));
    return { min: Math.min(...counts), max: Math.max(...counts), n: counts.length, again: count('Tampines', '07:30'), first };
  });
  assert.ok(spread.n > 40 && spread.min >= 12 && spread.max <= 16, 'about the same number on every train: ' + JSON.stringify(spread));
  assert.equal(spread.again, spread.first, 'same answer after looking at other routes');
  // demo-app.html: the same demo, straight into the app as someone who already signed up
  await dp.goto(site + '/demo-app.html');
  assert.match(await dtxt('.banner'), /Demo: try the app/);
  assert.match(await dtxt('main'), /Your best match today/);
  assert.deepEqual(apiCalls, [], 'demo-app never calls the accounts server either');
  assert.equal(await dp.evaluate(() => localStorage.getItem('carriage-account')), 'tok-real');
  assert.deepEqual(errors, []);
  console.log('All app checks passed.');
  await b.close();
})().catch(e => { console.log('FAILED:', e.message.split('\n')[0], (e.stack.match(/test.js:\d+/g) || []).join(' ')); process.exit(1); });
