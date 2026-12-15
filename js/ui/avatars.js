// Device-local profile art: no private photos in Git history or calendar exports.
import { clear, field, h, openModal, toast } from './dom.js';

export const AVATARS = {
  fox: { label: 'Sky Fox', emoji: '🦊' },
  rocket: { label: 'Rocket Rider', emoji: '🚀' },
  bubble: { label: 'Bubble Buddy', emoji: '🫧' },
  unicorn: { label: 'Starlight Unicorn', emoji: '🦄' },
  robot: { label: 'Pocket Robot', emoji: '🤖' },
  dinosaur: { label: 'Dino Dash', emoji: '🦖' },
};

const ownAvatar = (id) => typeof id === 'string' && Object.hasOwn(AVATARS, id);
const MAX_PHOTO_LENGTH = 200_000;
const isPhoto = (s) => typeof s === 'string' && s.length <= MAX_PHOTO_LENGTH
  && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(s);

export function defaultAvatar(id) {
  let hash = 0;
  for (const c of String(id ?? '')) hash = (Math.imul(31, hash) + c.codePointAt(0)) >>> 0;
  const choices = Object.keys(AVATARS);
  return choices[hash % choices.length];
}

function storageKey(store, id) {
  const c = store.config;
  const scope = store.mode === 'github' && c
    ? ['github', c.owner.toLowerCase(), c.repo.toLowerCase(), c.branch, c.path] : ['local'];
  return 'ftm.profileArt.' + JSON.stringify([...scope, id]);
}

export function readProfileArt(store, id, storage = globalThis.localStorage) {
  try {
    const p = JSON.parse(storage.getItem(storageKey(store, id)));
    return {
      avatar: ownAvatar(p?.avatar) ? p.avatar : defaultAvatar(id),
      photo: isPhoto(p?.photo) ? p.photo : null,
    };
  } catch {
    return { avatar: defaultAvatar(id), photo: null };
  }
}

export function saveProfileArt(store, id, draft, storage = globalThis.localStorage) {
  if (!ownAvatar(draft.avatar) || (draft.photo != null && !isPhoto(draft.photo))) {
    throw new Error('Choose a valid avatar or photo.');
  }
  storage.setItem(storageKey(store, id), JSON.stringify(draft));
}

export const MAX_CROP_ZOOM = 6;
const PHOTO_SIZE = 256;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function cropSquare(width, height, { zoom = 1, x = .5, y = .5 } = {}) {
  const side = Math.min(width, height) / clamp(zoom, 1, MAX_CROP_ZOOM);
  return [
    clamp(width * x - side / 2, 0, width - side),
    clamp(height * y - side / 2, 0, height - side),
    side, side,
  ];
}

export function moveCrop(width, height, crop, dx, dy, frameSize, zoom = crop.zoom) {
  const [left, top, side] = cropSquare(width, height, crop);
  const nextZoom = clamp(zoom, 1, MAX_CROP_ZOOM);
  const nextSide = Math.min(width, height) / nextZoom;
  return {
    zoom: nextZoom,
    x: clamp((left + side / 2 - dx * nextSide / frameSize) / width, nextSide / (2 * width), 1 - nextSide / (2 * width)),
    y: clamp((top + side / 2 - dy * nextSide / frameSize) / height, nextSide / (2 * height), 1 - nextSide / (2 * height)),
  };
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('This photo could not be read.'));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('This photo could not be opened. Try a JPEG, PNG or WebP.'));
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export async function prepareProfilePhoto(file) {
  if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP photo.');
  }
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose a photo smaller than 20 MB.');
  const image = await loadImage(file);
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('This photo has no usable pixels.');
  return image;
}

function drawCrop(canvas, image, crop) {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('This browser could not process the photo.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  context.drawImage(image, ...cropSquare(image.naturalWidth, image.naturalHeight, crop), 0, 0, PHOTO_SIZE, PHOTO_SIZE);
}

function encodeCrop(canvas) {
  const photo = canvas.toDataURL('image/jpeg', 0.84);
  if (!isPhoto(photo)) throw new Error('This photo could not be saved. Try another image.');
  return photo;
}

function avatarGraphic(avatar) {
  return h('span', { class: `profile-character profile-character-${avatar}` },
    h('span', { class: 'profile-spark' }, '✦'),
    h('span', { class: 'profile-emoji' }, AVATARS[avatar].emoji));
}

export function profileAvatar(ctx, member, { small = false, tiny = false, large = false, art } = {}) {
  const p = art || readProfileArt(ctx.store, member.id);
  const avatar = ownAvatar(p.avatar) ? p.avatar : defaultAvatar(member.id);
  const fallback = avatarGraphic(avatar);
  const photo = isPhoto(p.photo) ? h('img', {
    class: 'profile-photo', src: p.photo, alt: '',
    onerror: (e) => e.currentTarget.remove(),
  }) : null;
  return h('span', { class: `avatar profile-avatar${tiny ? ' avatar-xs' : small ? ' avatar-sm' : large ? ' avatar-lg' : ''}`, 'aria-hidden': 'true' },
    fallback, photo);
}

export function profilePictureButton(ctx, member) {
  return h('button', {
    type: 'button', class: 'btn btn-small btn-ghost profile-edit',
    'aria-label': `Edit picture for ${member.name}`,
    onclick: () => editProfilePicture(ctx, member),
  }, 'Edit picture');
}

function editProfilePicture(ctx, member) {
  const draft = readProfileArt(ctx.store, member.id);
  const preview = h('div', { class: 'profile-preview' });
  const choices = h('div', { class: 'profile-options', role: 'group', 'aria-label': 'Animated avatars' });
  const status = h('p', { class: 'muted small', role: 'status' });
  const upload = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
  const initialCrop = () => ({ zoom: 1, x: .5, y: .5 });
  let source = null;
  let crop = initialCrop();
  const pointers = new Map();
  const canvas = h('canvas', { width: PHOTO_SIZE, height: PHOTO_SIZE, 'aria-hidden': 'true' });
  const frame = h('div', {
    class: 'profile-crop-frame', tabindex: '0', role: 'group', 'aria-label': 'Position photo',
    'aria-describedby': 'profile-crop-instructions',
  }, canvas);
  const zoom = h('input', { type: 'range', min: 1, max: MAX_CROP_ZOOM, step: .01, value: 1 });
  const percent = h('output', { class: 'profile-zoom-value', 'aria-hidden': 'true' }, '100%');
  const reset = h('button', { type: 'button', class: 'btn btn-small', onclick: () => {
    crop = initialCrop();
    redraw();
  } }, 'Reset framing');
  const editor = h('div', { class: 'profile-crop-editor', hidden: true }, frame,
    h('p', { id: 'profile-crop-instructions', class: 'muted small' }, 'Drag or use arrow keys to center the face. Pinch or use the slider to zoom.'),
    field('Zoom', h('span', { class: 'profile-zoom' }, zoom, percent)),
    reset);
  function redraw() {
    if (!source) return;
    drawCrop(canvas, source, crop);
    zoom.value = String(crop.zoom);
    percent.textContent = `${Math.round(crop.zoom * 100)}%`;
    zoom.setAttribute('aria-valuetext', percent.textContent);
  }
  function reposition(dx, dy, nextZoom = crop.zoom) {
    if (!source) return;
    crop = moveCrop(source.naturalWidth, source.naturalHeight, crop, dx, dy, frame.clientWidth || PHOTO_SIZE, nextZoom);
    redraw();
  }
  zoom.addEventListener('input', () => reposition(0, 0, Number(zoom.value)));
  frame.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
    if (!Array.isArray(move)) return;
    e.preventDefault();
    reposition(...move);
  });
  frame.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    frame.setPointerCapture(e.pointerId);
  });
  frame.addEventListener('pointermove', (e) => {
    const old = pointers.get(e.pointerId);
    if (!old) return;
    const point = { x: e.clientX, y: e.clientY };
    const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)?.[1];
    pointers.set(e.pointerId, point);
    const dx = point.x - old.x;
    const dy = point.y - old.y;
    if (other) {
      const before = Math.hypot(old.x - other.x, old.y - other.y);
      const after = Math.hypot(point.x - other.x, point.y - other.y);
      if (before > 1) reposition(dx / 2, dy / 2, crop.zoom * after / before);
    } else reposition(dx, dy);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    frame.addEventListener(event, (e) => pointers.delete(e.pointerId));
  }
  let busy = false;
  let revision = 0;
  const avatarButtons = Object.entries(AVATARS).map(([id, a]) => {
    const button = h('button', {
      type: 'button', class: 'profile-option',
      onclick: () => {
        revision++;
        busy = false;
        upload.value = '';
        draft.avatar = id;
        draft.photo = null;
        source = null;
        pointers.clear();
        status.textContent = '';
        render();
      },
    }, h('span', { class: 'avatar profile-avatar avatar-sm', 'aria-hidden': 'true' }, avatarGraphic(id)), a.label);
    choices.append(button);
    return [id, button];
  });
  function render() {
    preview.hidden = !!source;
    editor.hidden = !source;
    clear(preview).append(profileAvatar(ctx, member, { art: draft, large: true }),
      h('span', null, draft.photo ? 'Photo preview' : AVATARS[draft.avatar].label));
    for (const [id, button] of avatarButtons) {
      button.setAttribute('aria-pressed', String(!source && !draft.photo && draft.avatar === id));
    }
  }
  render();
  upload.addEventListener('change', async () => {
    const file = upload.files?.[0];
    if (!file) return;
    const current = ++revision;
    busy = true;
    status.textContent = 'Preparing photo…';
    try {
      const image = await prepareProfilePhoto(file);
      if (current !== revision) return;
      const nextCrop = initialCrop();
      drawCrop(canvas, image, nextCrop);
      source = image;
      crop = nextCrop;
      pointers.clear();
      status.textContent = '';
      render();
      redraw();
    } catch (e) {
      if (current === revision) status.textContent = e.message;
    } finally {
      if (current === revision) {
        busy = false;
        upload.value = '';
      }
    }
  });
  openModal({
    title: `Profile picture: ${member.name}`,
    body: h('div', { class: 'form' }, preview,
      field('Upload a photo', upload, 'JPEG, PNG or WebP. The original is not stored. Re-select it to reframe a saved photo.'),
      editor,
      h('p', { class: 'muted small' }, 'Or pick an animated avatar below. Selecting one replaces the photo.'),
      choices, status),
    onClose: () => { revision++; },
    actions: [
      { label: 'Cancel', ghost: true },
      { label: 'Save picture', primary: true, onClick: () => {
        if (busy) return true;
        let photo = draft.photo;
        try {
          if (source) photo = encodeCrop(canvas);
        } catch (e) {
          status.textContent = e.message;
          return true;
        }
        try {
          saveProfileArt(ctx.store, member.id, { ...draft, photo });
        } catch {
          status.textContent = 'Could not save on this device. Check your browser storage and try again.';
          return true;
        }
        ctx.rerender();
        toast('Profile picture saved on this device.', { kind: 'ok' });
        return false;
      } },
    ],
  });
}
