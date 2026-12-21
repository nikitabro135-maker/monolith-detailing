'use strict';
// Панель работает без сервера: каждая публикация становится одним коммитом в репозитории сайта.
const OWNER = 'nikitabro135-maker', REPO = 'monolith-detailing', BRANCH = 'main';
const DATA = 'data/content.json', KEY = 'monolith-admin-token';
const $ = id => document.getElementById(id);
let token = '', content = null, savedText = '', savedSha = '', busy = false;
const uploads = new Map(); // путь в репозитории → {base64, url} до публикации

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('aria-') || name === 'for') node.setAttribute(name, value);
    else node[name] = value;
  }
  node.append(...children.filter(child => child != null));
  return node;
}
const serialize = () => JSON.stringify(content, null, 2) + '\n';
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), n => n.toString(16).padStart(2, '0')).join('');

// GitHub
async function api(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}${path}`, {
      method, cache: 'no-store', body: body && JSON.stringify(body),
      headers: {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}
    });
  } catch { throw new Error('Нет связи с GitHub. Проверьте интернет и повторите.'); }
  if (response.ok) return response.json();
  const messages = {
    401: 'Ключ не подходит или истёк. Создайте новый.',
    403: 'У ключа нет права менять сайт. Для Contents нужен доступ Read and write.',
    404: 'Ключ не видит репозиторий сайта. Проверьте, что он выбран в настройках ключа.',
    409: 'Сайт изменили в другом месте. Обновите страницу и повторите правки.',
    422: 'GitHub не принял изменения. Обновите страницу и повторите правки.'
  };
  const limited = response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0';
  const problem = new Error(limited ? 'Слишком много запросов. Подождите несколько минут.' : messages[response.status] || `Ошибка GitHub (${response.status}). Повторите позже.`);
  problem.status = response.status;
  throw problem;
}
async function readContent(ref) {
  const file = await api(`/contents/${DATA}?ref=${ref}`);
  const bytes = Uint8Array.from(atob(file.content.replace(/\s/g, '')), c => c.charCodeAt(0));
  return {text: new TextDecoder().decode(bytes), sha: file.sha};
}

// Вход
function savedToken() { return sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || ''; }
function forget() { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); token = ''; }
async function enter() {
  const file = await readContent(BRANCH);
  content = JSON.parse(file.text);
  for (const service of content.services) service.jobs ??= [];
  savedText = serialize();
  savedSha = file.sha;
  $('login').hidden = true;
  $('app').hidden = false;
  render();
  changed();
}
function showLogin(message = '') {
  $('login').hidden = false;
  $('app').hidden = true;
  $('login-error').textContent = message;
}
$('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const value = $('token').value.trim();
  if (!/^github_pat_\w+$/.test(value)) {
    $('login-error').textContent = 'Нужен ключ, который начинается с github_pat_. Инструкция ниже.';
    return;
  }
  const button = event.submitter || event.target.querySelector('button');
  button.disabled = true;
  $('login-error').textContent = '';
  token = value;
  try {
    await enter();
    ($('remember').checked ? localStorage : sessionStorage).setItem(KEY, token);
    $('token').value = '';
  } catch (problem) { token = ''; showLogin(problem.message); }
  button.disabled = false;
});
$('logout').onclick = () => {
  if (busy) return;
  if (dirty() && !confirm('Выйти? Неопубликованные изменения пропадут.')) return;
  forget();
  savedText = content = null;
  location.reload();
};

// Изменения
const dirty = () => Boolean(content) && serialize() !== savedText;
function status(text, bad = false) { $('status').textContent = text; $('status').className = bad ? 'error' : ''; }
function changed() {
  const has = dirty();
  $('publish').disabled = busy || !has;
  status(has ? 'Есть неопубликованные изменения' : 'Все изменения опубликованы');
}
addEventListener('beforeunload', event => { if (busy || dirty()) event.preventDefault(); });

// Поля
function field(label, object, key, options = {}) {
  const {rows, number, decimal, optional, list, limit, max = 200, ...rest} = options;
  const input = el(rows ? 'textarea' : 'input', {value: list ? object[key].join('\n') : decimal ? String(object[key] ?? '').replace('.', ',') : object[key] ?? '', maxLength: max, ...rest});
  if (rows) input.rows = rows;
  if (number) input.inputMode = decimal ? 'decimal' : 'numeric';
  input.oninput = () => {
    input.removeAttribute('aria-invalid');
    if (number) {
      const digits = input.value.replace(/\s/g, '').replace(',', '.');
      const valid = (decimal ? /^\d{1,4}(\.\d{1,2})?$/ : /^\d{1,9}$/).test(digits);
      object[key] = valid ? Number(digits) : null;
    } else if (list) object[key] = input.value.split('\n').map(line => line.trim()).filter(Boolean);
    else object[key] = input.value.trim();
    changed();
  };
  input.check = () => number ? (optional ? !input.value.trim() || (object[key] != null && object[key] <= limit()) : object[key] > 0) : list ? object[key].length > 0 : !rest.required || Boolean(object[key]);
  return el('label', {}, label, input);
}
async function shrink(file) {
  let image;
  try { image = await createImageBitmap(file, {imageOrientation: 'from-image'}); }
  catch { throw new Error('Не удалось открыть фото. Подойдут JPG, PNG или WebP.'); }
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = el('canvas', {width: Math.round(image.width * scale), height: Math.round(image.height * scale)});
  const context = canvas.getContext('2d');
  context.fillStyle = '#121216';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  // Перерисовка заодно убирает из файла геометку и данные камеры.
  const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', .84));
  if (!blob) throw new Error('Не удалось обработать фото. Попробуйте другое.');
  const base64 = await new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result.split(',')[1]);
    reader.onerror = fail;
    reader.readAsDataURL(blob);
  });
  return {base64, url: URL.createObjectURL(blob)};
}
function photo(label, object, key, required) {
  const box = el('div', {className: 'photo'});
  box.check = () => !required || Boolean(object[key]);
  function draw() {
    const path = object[key];
    const input = el('input', {type: 'file', accept: 'image/*', 'aria-label': `${label}: ${path ? 'заменить' : 'выбрать'}`});
    input.onchange = async () => {
      if (!input.files[0]) return;
      status('Обрабатываю фото…');
      try {
        const image = await shrink(input.files[0]);
        const name = `uploads/${uid()}.jpg`;
        uploads.set(name, image);
        object[key] = name;
        if ('alt' in object) object.alt = object.title || object.name;
        if ('position' in object) object.position = '';
        box.classList.remove('invalid');
        draw();
        changed();
      } catch (problem) { status(problem.message, true); }
    };
    box.replaceChildren(
      el('span', {className: 'hint', textContent: label}),
      path ? el('img', {src: uploads.get(path)?.url || '../' + path, alt: ''}) : el('div', {className: 'empty-photo', textContent: 'Фото не выбрано'}),
      el('div', {className: 'actions'},
        el('span', {className: 'file'}, path ? 'Заменить' : 'Выбрать фото', input),
        path && !required ? el('button', {type: 'button', textContent: 'Убрать', onclick: () => { object[key] = ''; draw(); changed(); }}) : null)
    );
  }
  draw();
  return box;
}
const opened = new WeakSet(), exampleKeys = new WeakMap();
function exampleKey(plan) {
  if (!exampleKeys.has(plan)) exampleKeys.set(plan, {});
  return exampleKeys.get(plan);
}
function item(object, title, ...body) {
  const heading = el('span', {textContent: title});
  const node = el('details', {className: 'item', open: opened.has(object)}, el('summary', {}, heading), el('div', {className: 'body'}, ...body));
  node.ontoggle = () => node.open ? opened.add(object) : opened.delete(object);
  return node;
}
function tools(list, index, name, removable = true) {
  const move = step => () => { [list[index], list[index + step]] = [list[index + step], list[index]]; render(); changed(); };
  return el('div', {className: 'actions'},
    el('button', {type: 'button', textContent: 'Выше', disabled: index === 0, onclick: move(-1)}),
    el('button', {type: 'button', textContent: 'Ниже', disabled: index === list.length - 1, onclick: move(1)}),
    el('button', {type: 'button', className: 'danger', textContent: `Удалить ${name}`, disabled: !removable, onclick: () => {
      if (!confirm(`Удалить ${name}? С сайта пропадёт после публикации.`)) return;
      list.splice(index, 1); render(); changed();
    }}));
}
const example = () => ({unit: '', materials: null, title: '', example: '', photo: '', alt: '', position: ''});
const newPlan = () => ({name: '', price: null, days: null, items: [], ...example()});
const newJob = () => ({name: '', rates: [null, null, null, null], hours: [null, null, null, null], ...example()});
const CARS = ['Купе', 'Седан', 'SUV', 'Эксклюзив'];
// Поля, которые видны в разделе сайта «Цены и примеры».
function exampleFields(object, base) {
  return [
    field('Объём работы', object, 'unit', {max: 80, placeholder: 'Передний бампер целиком'}),
    field('Материалы для купе, ₽, необязательно и не больше цены', object, 'materials', {number: true, optional: true, limit: () => base() || 0}),
    field('Заголовок примера', object, 'title', {max: 80}),
    field('Описание примера', object, 'example', {rows: 4, max: 600}),
    photo('Фото примера', object, 'photo', false)];
}
function jobItem(jobs, k) {
  const job = jobs[k];
  return item(job, job.name || 'Новая позиция',
    field('Название', job, 'name', {required: true, max: 60}),
    el('div', {className: 'rates'}, ...CARS.flatMap((car, c) => [
      field(`${car}, цена от, ₽`, job.rates, c, {number: true}),
      field(`${car}, часов`, job.hours, c, {number: true, decimal: true})])),
    el('p', {className: 'hint', textContent: 'Полчаса пишите как 0,5. От 24 часов сайт показывает дни: 48 часов это 2 дня.'}),
    ...exampleFields(job, () => job.rates[0]),
    tools(jobs, k, 'позицию'));
}

function focusLast(service, selector) {
  const box = $('services').querySelectorAll(':scope > details')[content.services.indexOf(service)];
  [...box.querySelectorAll(selector)].at(-1).querySelector('input').focus();
}
function render() {
  const {services, works} = content;
  $('services').replaceChildren(
    ...services.map((service, i) => item(service, service.name || 'Новая услуга',
      field('Название услуги', service, 'name', {required: true, max: 40}),
      photo('Фото услуги', service, 'photo', false),
      ...service.plans.map((plan, j) => el('div', {className: 'plan'},
        el('div', {className: 'row'},
          field('Пакет', plan, 'name', {required: true, max: 60}),
          field('Цена от, ₽', plan, 'price', {number: true}),
          field('Срок, дней', plan, 'days', {number: true})),
        field('Что входит, каждый пункт с новой строки', plan, 'items', {list: true, rows: 4, max: 1500}),
        item(exampleKey(plan), 'Пример в прайсе', ...exampleFields(plan, () => plan.price)),
        tools(service.plans, j, 'пакет', service.plans.length > 1))),
      el('div', {className: 'plan'},
        el('h3', {textContent: 'Отдельные работы'}),
        ...service.jobs.map((job, k) => jobItem(service.jobs, k)),
        el('button', {type: 'button', textContent: 'Добавить позицию', onclick: () => {
          const job = newJob();
          service.jobs.push(job); opened.add(job); render(); changed();
          focusLast(service, '.item .item');
        }})),
      el('div', {className: 'plan'},
        el('button', {type: 'button', textContent: 'Добавить пакет', onclick: () => { service.plans.push(newPlan()); render(); changed(); }}),
        tools(services, i, 'услугу', services.length > 1)))),
    el('button', {type: 'button', textContent: 'Добавить услугу', onclick: () => {
      const service = {id: uid(), name: '', photo: '', alt: '', plans: [newPlan()], jobs: []};
      services.push(service); opened.add(service); render(); changed();
      $('services').querySelector(':scope > details:last-of-type input').focus();
    }}));
  $('works').replaceChildren(
    el('button', {type: 'button', textContent: 'Добавить работу', onclick: () => {
      const work = {id: uid(), title: '', text: '', photo: '', before: ''};
      works.unshift(work); opened.add(work); render(); changed();
      $('works').querySelector('details input').focus();
    }}),
    works.length ? null : el('p', {className: 'hint', textContent: 'Работ пока нет. Раздел появится на сайте после первой публикации.'}),
    ...works.map((work, i) => item(work, work.title || 'Новая работа',
      field('Название', work, 'title', {required: true, max: 80, placeholder: 'BMW X5, полная оклейка'}),
      field('Описание, необязательно', work, 'text', {rows: 3, max: 600}),
      el('div', {className: 'photos'}, photo('Фото после работы', work, 'photo', true), photo('Фото до, необязательно', work, 'before', false)),
      tools(works, i, 'работу'))));
  // replaceChildren превращает null в текст
  for (const node of [...$('works').childNodes]) if (node.nodeType === 3) node.remove();
}
function show(view) {
  for (const button of document.querySelectorAll('[data-view]')) {
    const on = button.dataset.view === view;
    button.setAttribute('aria-pressed', String(on));
    $(button.dataset.view).hidden = !on;
  }
}
document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => show(button.dataset.view));

// Публикация
function validate() {
  let first = null;
  for (const node of document.querySelectorAll('#app input, #app textarea, #app .photo')) {
    if (!node.check || node.check()) continue;
    if (node.classList.contains('photo')) node.classList.add('invalid');
    else node.setAttribute('aria-invalid', 'true');
    first ||= node;
  }
  if (!first) return true;
  show(first.closest('section').id);
  for (let box = first.closest('details'); box; box = box.parentElement.closest('details')) box.open = true;
  (first.matches('.photo') ? first.querySelector('input') : first).focus();
  first.scrollIntoView({block: 'center'});
  status('Заполните отмеченные поля', true);
  return false;
}
const files = text => new Set(text.match(/uploads\/[0-9a-f]{12}\.jpg/g) || []);
// Хеш файла в git: по нему видно, менял ли кто-то данные после нас.
async function blobSha(text) {
  const body = new TextEncoder().encode(text);
  const data = await new Blob([`blob ${body.length}\0`, body]).arrayBuffer();
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', data)), n => n.toString(16).padStart(2, '0')).join('');
}
async function publish() {
  if (busy || !dirty() || !validate()) return;
  busy = true;
  $('publish').disabled = true;
  $('app').querySelector('main').inert = true;
  try {
    status('Проверяю сайт…');
    const text = serialize();
    const head = (await api(`/git/ref/heads/${BRANCH}`)).object.sha;
    if ((await readContent(head)).sha !== savedSha) throw new Error('Сайт изменили в другом месте. Обновите страницу и повторите правки.');
    const used = files(text);
    const tree = [{path: DATA, mode: '100644', type: 'blob', content: text}];
    const fresh = [...uploads].filter(([path]) => used.has(path));
    for (const [i, [path, image]] of fresh.entries()) {
      status(`Загружаю фото ${i + 1} из ${fresh.length}…`);
      image.sha ||= (await api('/git/blobs', 'POST', {content: image.base64, encoding: 'base64'})).sha;
      tree.push({path, mode: '100644', type: 'blob', sha: image.sha});
    }
    for (const path of files(savedText)) if (!used.has(path)) tree.push({path, mode: '100644', type: 'blob', sha: null});
    status('Сохраняю…');
    const base = (await api(`/git/commits/${head}`)).tree.sha;
    const created = await api('/git/trees', 'POST', {base_tree: base, tree});
    const commit = await api('/git/commits', 'POST', {message: 'Обновление услуг и работ через админ-панель', tree: created.sha, parents: [head]});
    await api(`/git/refs/heads/${BRANCH}`, 'PATCH', {sha: commit.sha, force: false});
    savedText = text;
    savedSha = await blobSha(text);
    busy = false;
    $('app').querySelector('main').inert = false;
    render();
    changed();
    waitLive(text);
  } catch (problem) {
    busy = false;
    $('app').querySelector('main').inert = false;
    $('publish').disabled = false;
    status(problem.message, true);
  }
}
async function waitLive(text) {
  status('Сохранено. Сайт обновится через минуту-две…');
  for (let i = 0; i < 40; i++) {
    await new Promise(done => setTimeout(done, 5000));
    if (busy || dirty() || savedText !== text) return;
    try {
      const response = await fetch(`../${DATA}?t=${Date.now()}`, {cache: 'no-store'});
      if (response.ok && await response.text() === text) { status('Готово, изменения уже на сайте'); return; }
    } catch {}
  }
  status('Сохранено, но сайт ещё не обновился. Проверьте его через несколько минут.');
}
$('publish').onclick = publish;

$('repo-name').textContent = REPO;
$('token-link').href = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
  name: 'Monolith admin', description: 'Админ-панель сайта', target_name: OWNER, expires_in: '90', contents: 'write'});
token = savedToken();
if (token) enter().catch(problem => { if (problem.status === 401) forget(); showLogin(problem.message); });
else showLogin();
