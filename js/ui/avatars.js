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

export function cropSquare(width, height) {
  const side = Math.min(width, height);
  return [(width - side) / 2, (height - side) / 2, side, side];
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
  const canvas = h('canvas', { width: 256, height: 256 });
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('This browser could not process the photo.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 256, 256);
  context.drawImage(image, ...cropSquare(image.naturalWidth, image.naturalHeight), 0, 0, 256, 256);
  const photo = canvas.toDataURL('image/jpeg', 0.84);
  if (!isPhoto(photo)) throw new Error('This photo could not be saved. Try another image.');
  return photo;
}

function avatarGraphic(avatar) {
  return h('span', { class: `profile-character profile-character-${avatar}` },
    h('span', { class: 'profile-spark' }, '✦'),
    h('span', { class: 'profile-emoji' }, AVATARS[avatar].emoji));
}

export function profileAvatar(ctx, member, { small = false, art } = {}) {
  const p = art || readProfileArt(ctx.store, member.id);
  const avatar = ownAvatar(p.avatar) ? p.avatar : defaultAvatar(member.id);
  const fallback = avatarGraphic(avatar);
  const photo = isPhoto(p.photo) ? h('img', {
    class: 'profile-photo', src: p.photo, alt: '',
    onerror: (e) => e.currentTarget.remove(),
  }) : null;
  return h('span', { class: `avatar profile-avatar${small ? ' avatar-sm' : ''}`, 'aria-hidden': 'true' },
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
        status.textContent = '';
        render();
      },
    }, h('span', { class: 'avatar profile-avatar avatar-sm', 'aria-hidden': 'true' }, avatarGraphic(id)), a.label);
    choices.append(button);
    return [id, button];
  });
  function render() {
    clear(preview).append(profileAvatar(ctx, member, { art: draft }),
      h('span', null, draft.photo ? 'Photo preview' : AVATARS[draft.avatar].label));
    for (const [id, button] of avatarButtons) {
      button.setAttribute('aria-pressed', String(!draft.photo && draft.avatar === id));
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
      const photo = await prepareProfilePhoto(file);
      if (current !== revision) return;
      draft.photo = photo;
      status.textContent = '';
      render();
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
      field('Upload a photo', upload, 'JPEG, PNG or WebP. Cropped to a square and saved only on this device.'),
      h('p', { class: 'muted small' }, 'Or pick an animated avatar below. Selecting one replaces the photo.'),
      choices, status),
    onClose: () => { revision++; },
    actions: [
      { label: 'Cancel', ghost: true },
      { label: 'Save picture', primary: true, onClick: () => {
        if (busy) return true;
        try {
          saveProfileArt(ctx.store, member.id, draft);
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
