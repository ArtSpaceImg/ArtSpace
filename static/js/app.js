(() => {
  'use strict';

  const cfg     = window.ARTSPACE || {};
  const root    = document.documentElement;
  const toastEl = document.getElementById('toast');
  let toastTimer;

  /* ================= Утилиты ================= */
  function toast(msg, type = 'info') {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.toggle('toast-error', type === 'error');
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
    }[c]));
  }

  function humanizeISO(iso) {
      if (!iso) return '';
      try {
        const s  = iso.endsWith('Z') ? iso : iso + 'Z';
        const dt = new Date(s);
        if (isNaN(dt)) return '';
        const sec = Math.floor((Date.now() - dt.getTime()) / 1000);
        if (sec < 60)    return 'только что';
        if (sec < 3600)  return Math.floor(sec / 60) + ' мин назад';
        if (sec < 86400) return Math.floor(sec / 3600) + ' ч назад';
        const days = Math.floor(sec / 86400);
        if (days < 30)   return days + ' дн назад';
        return dt.toLocaleDateString('ru-RU');
      } catch (e) { return ''; }
    }

  function hueOf(name) {
    return [...String(name || 'x')]
      .reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360;
  }

  function initialOf(name) {
    return (String(name || '?').trim().charAt(0) || '?').toUpperCase();
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(opts.headers || {})
      },
      ...opts
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || `HTTP ${res.status}`);
      err.status = res.status;
      err.data   = data;
      throw err;
    }
    return data;
  }

  const isAuthError = err => err && (err.status === 401 || err.status === 403);
    /* ================= Flash через sessionStorage ================= */
  function setFlash(msg) {
    try { sessionStorage.setItem('artspace-flash', msg); } catch (e) {}
  }

  function consumeFlash() {
    try {
      const msg = sessionStorage.getItem('artspace-flash');
      if (msg) {
        sessionStorage.removeItem('artspace-flash');
        toast(msg);
      }
    } catch (e) {}
  }
  consumeFlash();
  /* ================= Тема ================= */
  const THEME_KEY = 'artspace-theme';

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
  }

  if (!root.getAttribute('data-theme')) {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(saved || (prefersDark ? 'dark' : 'light'));
    } catch (e) {}
  }

  const themeToggle = document.getElementById('themeToggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const current = root.getAttribute('data-theme') || 'light';
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });
  }

  try {
    if (!localStorage.getItem(THEME_KEY)) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = e => applyTheme(e.matches ? 'dark' : 'light');
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  } catch (e) {}

  /* ================= Лайки ================= */
  document.querySelectorAll('[data-action="like"]').forEach(btn => {
    const card = btn.closest('[data-id]');
    if (!card) return;
    const id      = card.dataset.id;
    const countEl = btn.querySelector('[data-role="likes"]');
    let liked     = btn.classList.contains('active');
    let busy      = false;

    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;

      const prev = parseInt(countEl.textContent, 10) || 0;
      liked = !liked;

      countEl.textContent = Math.max(0, prev + (liked ? 1 : -1));
      btn.classList.toggle('active', liked);
      btn.classList.remove('pop');
      void btn.offsetWidth;
      if (liked) btn.classList.add('pop');

      try {
        const data = await api(`/like/${id}`, {
          method: 'POST',
          body: JSON.stringify({ liked })
        });
        if (typeof data.likes === 'number') countEl.textContent = data.likes;
        if (data.liked !== undefined) {
          liked = !!data.liked;
          btn.classList.toggle('active', liked);
        }
      } catch (err) {
        liked = !liked;
        countEl.textContent = prev;
        btn.classList.toggle('active', liked);
        toast(isAuthError(err)
          ? 'Войдите, чтобы поставить лайк'
          : 'Не удалось сохранить лайк', 'error');
      } finally {
        busy = false;
      }
    });
  });

  /* ================= Комментарии ================= */
  document.querySelectorAll('[data-action="comment"]').forEach(form => {
    const card = form.closest('[data-id]');
    if (!card) return;
    const id      = card.dataset.id;
    const input   = form.querySelector('.comment-input');
    const list    = card.querySelector('[data-role="comments"]');
    const counter = card.querySelector('[data-role="comment-count"]');

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text || input.disabled) return;

      input.disabled = true;
      try {
        const data = await api(`/comment/${id}`, {
          method: 'POST',
          body: JSON.stringify({ text })
        });
        const c = data.comment;
        if (!c) throw new Error('bad response');

                const empty = list.querySelector('.no-comments');
        if (empty) empty.remove();

        const node = document.createElement('div');
        node.className = 'comment';
        node.dataset.commentId = c.id;

        const plateClass = c.nameplate ? `nameplate-area ${c.nameplate}` : 'nameplate-area';
        const avatarHtml = c.avatar_url
            ? `<img src="${escapeHtml(c.avatar_url)}" alt="${escapeHtml(c.author)}" class="avatar-img">`
            : escapeHtml(initialOf(c.author));
        const colorStyle = c.name_color ? `style="color:${escapeHtml(c.name_color)}"` : '';
        const badge = c.has_subscription ? `<span class="badge-pikme">pikme</span>` : '';

        node.innerHTML = `
          <div class="${plateClass}">
            <div class="avatar sm" style="--h:${hueOf(c.author)}">${avatarHtml}</div>
            <div class="comment-body">
              <div class="comment-head">
                <span class="comment-author" ${colorStyle}>${escapeHtml(c.author)}</span>
                ${badge}
                <span class="comment-time">только что</span>
              </div>
              <div class="comment-text">${escapeHtml(c.text)}</div>
            </div>
          </div>`;
        list.appendChild(node);
        list.scrollTop = list.scrollHeight;

        if (counter) counter.textContent =
          (parseInt(counter.textContent, 10) || 0) + 1;
        input.value = '';
      } catch (err) {
        toast(isAuthError(err)
          ? 'Войдите, чтобы комментировать'
          : 'Не удалось отправить комментарий', 'error');
      } finally {
        input.disabled = false;
        input.focus();
      }
    });
  });

  document.querySelectorAll('[data-action="focus-comment"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const card = btn.closest('[data-id]');
      const input = card && card.querySelector('.comment-input');
      if (input) input.focus();
    });
  });

  /* ================= Удаление постов/комментариев/админ-кнопки ================= */
  document.addEventListener('click', async e => {

    /* ---------- Удаление работы ---------- */
    const delPost = e.target.closest('[data-action="delete-post"]');
    if (delPost) {
      const card = delPost.closest('[data-id]');
      if (!card) return;

      const ok = await confirmDialog({
        title:  'Удалить работу?',
        text:   'Работа и все её комментарии исчезнут безвозвратно.',
        okText: 'Удалить'
      });
      if (!ok) return;

      try {
        await api(`/delete/${card.dataset.id}`, { method: 'POST' });
        card.remove();
        toast('Работа удалена');
      } catch (err) {
        toast('Не удалось удалить работу', 'error');
      }
      return;
    }

    /* ---------- Удаление комментария ---------- */
    const delC = e.target.closest('[data-action="delete-comment"]');
    if (delC) {
      const node = delC.closest('[data-comment-id]');
      if (!node) return;

      const ok = await confirmDialog({
        title:  'Удалить комментарий?',
        text:   'Действие нельзя отменить.',
        okText: 'Удалить'
      });
      if (!ok) return;

      try {
        await api(`/comment/${node.dataset.commentId}/delete`, { method: 'POST' });
        const card = node.closest('[data-id]');
        node.remove();
        if (card) {
          const counter = card.querySelector('[data-role="comment-count"]');
          if (counter) counter.textContent = Math.max(
            0, (parseInt(counter.textContent, 10) || 0) - 1
          );
        }
        toast('Комментарий удалён');
      } catch (err) {
        toast('Не удалось удалить комментарий', 'error');
      }
      return;
    }

    /* ---------- Админ: удаление аватара ---------- */
    const adminAvatar = e.target.closest('[data-action="admin-clear-avatar"]');
    if (adminAvatar) {
      const userId = adminAvatar.dataset.userId;
      if (!userId) return;

      const ok = await confirmDialog({
        title:  'Удалить аватар пользователя?',
        text:   'Пользователь сможет загрузить новый в любой момент.',
        okText: 'Удалить'
      });
      if (!ok) return;

      try {
        await api(`/admin/user/${userId}/clear-avatar`, { method: 'POST' });
        const preview = document.querySelector('.profile-avatar');
        if (preview) preview.innerHTML = '';
        adminAvatar.remove();
        toast('Аватар удалён');
      } catch (err) {
        toast('Не удалось удалить аватар', 'error');
      }
      return;
    }

    /* ---------- Админ: удаление баннера ---------- */
    const adminBanner = e.target.closest('[data-action="admin-clear-banner"]');
    if (adminBanner) {
      const userId = adminBanner.dataset.userId;
      if (!userId) return;

      const ok = await confirmDialog({
        title:  'Удалить баннер пользователя?',
        text:   'Пользователь сможет загрузить новый в любой момент.',
        okText: 'Удалить'
      });
      if (!ok) return;

      try {
        await api(`/admin/user/${userId}/clear-banner`, { method: 'POST' });
        const banner = document.querySelector('.banner');
        if (banner) banner.style.backgroundImage = '';
        adminBanner.remove();
        toast('Баннер удалён');
      } catch (err) {
        toast('Не удалось удалить баннер', 'error');
      }
    }
        /* ---------- Удаление обучающего материала (админ) ---------- */
    const delMat = e.target.closest('[data-action="delete-material"]');
    if (delMat) {
      const id = delMat.dataset.materialId;
      if (!id) return;

      const ok = await confirmDialog({
        title:  'Удалить материал?',
        text:   'Материал исчезнет со страницы «Обучение».',
        okText: 'Удалить'
      });
      if (!ok) return;

      try {
        await api(`/learn/${id}/delete`, { method: 'POST' });
        const card = delMat.closest('[data-material-id]');
        if (card) card.remove();
        toast('Материал удалён');
      } catch (err) {
        toast('Не удалось удалить материал', 'error');
      }
    }
        /* ---------- Админ: переключение Pikme+ ---------- */
    const adminToggleSub = e.target.closest('[data-action="admin-toggle-subscription"]');
    if (adminToggleSub) {
      const userId = adminToggleSub.dataset.userId;
      if (!userId) return;

      const isCurrently = adminToggleSub.dataset.hasSub === '1';
      const action = isCurrently ? 'Отключить' : 'Включить';
      const ok = await confirmDialog({
        title: `${action} Pikme+?`,
        text: isCurrently
          ? 'Пользователь потеряет доступ к привилегиям подписки.'
          : 'Пользователь получит плашку pikme и привилегии подписки.',
        okText: action
      });
      if (!ok) return;

      try {
        const data = await api(`/admin/user/${userId}/toggle-subscription`, {
          method: 'POST'
        });
        adminToggleSub.dataset.hasSub = data.has_subscription ? '1' : '0';
        adminToggleSub.textContent = data.has_subscription
          ? 'Отключить Pikme+' : 'Включить Pikme+';
        toast(data.has_subscription ? 'Pikme+ включён' : 'Pikme+ отключён');
        setTimeout(() => window.location.reload(), 400);
      } catch (err) {
        toast('Не удалось изменить статус', 'error');
      }
      return;
    }
  });

  /* ================= Профиль: аватар-файл ================= */
  const avatarForm = document.getElementById('avatarForm');
  if (avatarForm) {
    avatarForm.addEventListener('submit', async e => {
      e.preventDefault();
      const status = avatarForm.querySelector('[data-role="avatar-status"]');
      if (status) status.textContent = 'Загрузка…';

      try {
        const fd  = new FormData(avatarForm);
        const res = await fetch(avatarForm.action, { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || 'fail');

        setFlash('Аватар обновлён');
        window.location.reload();
      } catch (err) {
        if (status) status.textContent = 'Ошибка';
        toast('Не удалось обновить аватар', 'error');
      }
    });
  }

  /* ================= Профиль: пресеты ================= */
    document.querySelectorAll('[data-avatar-preset]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const url = btn.dataset.avatarPreset;
      if (!url) return;
      try {
        await api('/profile/avatar', {
          method: 'POST',
          body: JSON.stringify({ url })
        });
        setFlash('Аватар обновлён');
        window.location.reload();
      } catch (err) {
        toast('Не удалось обновить аватар', 'error');
      }
    });
  });

  /* ================= Профиль: баннер ================= */
  const bannerForm = document.getElementById('bannerForm');
  if (bannerForm) {
    bannerForm.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const fd  = new FormData(bannerForm);
        const res = await fetch(bannerForm.action, { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
                if (!res.ok || !data.ok) {
          if (data.error === 'subscription_required') {
            toast('Смена баннера доступна только с Pikme+', 'error');
            return;
          }
          throw new Error(data.error || 'fail');
        }

        setFlash('Баннер обновлён');
        window.location.reload();
      } catch (err) {
        toast('Не удалось обновить баннер', 'error');
      }
    });
  }

  /* ================= Модальное подтверждение ================= */
  const confirmModal  = document.getElementById('confirmModal');
  const confirmTitle  = document.getElementById('confirmTitle');
  const confirmText   = document.getElementById('confirmText');
  const confirmOkBtn  = document.getElementById('confirmOk');
  let   confirmResolve = null;

  function confirmDialog({ title = 'Подтверждение',
                           text  = '',
                           okText = 'Подтвердить' } = {}) {
    return new Promise(resolve => {
      // fallback, если разметки нет
      if (!confirmModal) {
        resolve(window.confirm(text || title));
        return;
      }
      confirmTitle.textContent = title;
      confirmText.textContent  = text;
      confirmOkBtn.textContent = okText;
      confirmModal.hidden      = false;
  // На случай, если предыдущая сессия оставила body заблокированным
      document.body.style.overflow = '';
      confirmResolve = resolve;
      setTimeout(() => confirmOkBtn.focus(), 60);
    });
  }

  function closeConfirm(result) {
    if (!confirmModal || confirmModal.hidden) return;
    confirmModal.hidden = true;
    document.body.style.overflow = '';
    const r = confirmResolve;
    confirmResolve = null;
    if (r) r(result);
  }

  if (confirmModal) {
    confirmModal.addEventListener('click', e => {
      if (e.target.closest('[data-modal-close]')) closeConfirm(false);
    });
    confirmOkBtn.addEventListener('click', () => closeConfirm(true));

    document.addEventListener('keydown', e => {
      if (confirmModal.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); closeConfirm(false); }
      if (e.key === 'Enter')  { e.preventDefault(); closeConfirm(true);  }
    });
  }

  /* ================= Выход (возврат на ленту) ================= */
  document.querySelectorAll('[data-action="logout"]').forEach(el => {
    el.addEventListener('click', async e => {
      const href = el.getAttribute('href') || '/logout';

      if (!el.dataset.confirm) {
        if (el.tagName !== 'A') { e.preventDefault(); window.location.href = href; }
        return;
      }

      e.preventDefault();
      const ok = await confirmDialog({
        title:  'Выйти из аккаунта?',
        text:   'Вы всегда сможете войти снова под тем же email.',
        okText: 'Выйти'
      });
      if (ok) window.location.href = href;
    });
  });

  /* ================= Подписка / отписка ================= */
  document.querySelectorAll('[data-action="follow"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const userId   = btn.dataset.userId;
      const following = btn.dataset.following === '1';
      if (!userId) return;

      btn.disabled = true;
      try {
        const data = await api(`/follow/${userId}`, {
          method: 'POST',
          body: JSON.stringify({ follow: !following })
        });

        const now = !!data.following;
        btn.dataset.following = now ? '1' : '0';
        btn.textContent = now ? 'Отписаться' : 'Подписаться';
        btn.classList.toggle('active', now);
        btn.classList.toggle('btn-primary', !now);

        const counter = document.querySelector('[data-role="followers-count"]');
        if (counter && typeof data.followers === 'number') {
          counter.textContent = data.followers;
        }

        toast(now ? 'Вы подписались' : 'Вы отписались');
      } catch (err) {
        if (isAuthError(err)) {
          toast('Войдите, чтобы подписаться', 'error');
        } else {
          toast('Не удалось выполнить действие', 'error');
        }
      } finally {
        btn.disabled = false;
      }
    });
  });
  /* ================= Лайтбокс ================= */
  const lightbox = document.getElementById('lightbox');
  if (lightbox) {
    const lbImage        = document.getElementById('lbImage');
    const lbThumbs       = document.getElementById('lbThumbs');
    const lbAuthorAvatar = document.getElementById('lbAuthorAvatar');
    const lbAuthorName   = document.getElementById('lbAuthorName');
    const lbMeta         = document.getElementById('lbMeta');
    const lbTitle        = document.getElementById('lbTitle');
    const lbDesc = document.getElementById('lbDesc');
    const lbTags         = document.getElementById('lbTags');
    const lbLike         = document.getElementById('lbLike');
    const lbLikeCount    = document.getElementById('lbLikeCount');
    const lbCommentFocus = document.getElementById('lbCommentFocus');
    const lbCommentCount = document.getElementById('lbCommentCount');
    const lbComments     = document.getElementById('lbComments');
    const lbCommentForm  = document.getElementById('lbCommentForm');
    const lbCommentInput = document.getElementById('lbCommentInput');
    const lbPrev         = lightbox.querySelector('[data-lb-prev]');
    const lbNext         = lightbox.querySelector('[data-lb-next]');

    let currentList       = [];   // id работ в текущей странице
    let currentArtworkIdx = 0;    // индекс поста
    let currentImageIdx   = 0;    // индекс изображения внутри поста
    let currentArtwork    = null;
    const cache           = {};

        function renderComments(art) {
      lbComments.innerHTML = '';
      if (!art.comments || !art.comments.length) {
        lbComments.innerHTML =
          '<div class="no-comments">Пока нет комментариев — будьте первым!</div>';
        return;
      }
      art.comments.forEach(c => {
        const node = document.createElement('div');
        node.className = 'comment';
        node.dataset.commentId = c.id;

        // ВАЖНО: используем правильные ключи (author_avatar, author_has_subscription и т.д.),
        // которые приходят из функции fetch_artworks в app.py
        const plateClass = c.author_nameplate ? `nameplate-area ${c.author_nameplate}` : 'nameplate-area';
        const avatarHtml = c.author_avatar
            ? `<img src="${escapeHtml(c.author_avatar)}" alt="${escapeHtml(c.author_name)}" class="avatar-img">`
            : escapeHtml(initialOf(c.author_name));
        const colorStyle = c.author_name_color ? `style="color:${escapeHtml(c.author_name_color)}"` : '';
        const badge = c.author_has_subscription ? `<span class="badge-pikme">pikme</span>` : '';

        node.innerHTML = `
          <div class="${plateClass}">
            <div class="avatar sm" style="--h:${hueOf(c.author_name)}">${avatarHtml}</div>
            <div class="comment-body">
              <div class="comment-head">
                <span class="comment-author" ${colorStyle}>${escapeHtml(c.author_name)}</span>
                ${badge}
                <span class="comment-time">${humanizeISO(c.created_at)}</span>
              </div>
              <div class="comment-text">${escapeHtml(c.text)}</div>
            </div>
          </div>`;
        lbComments.appendChild(node);
      });
    }

    function renderThumbs(art, activeIdx) {
      const images = art.images && art.images.length
        ? art.images : [art.image];
      if (images.length < 2) {
        lbThumbs.hidden = true;
        lbThumbs.innerHTML = '';
        return;
      }
      lbThumbs.hidden = false;
      lbThumbs.innerHTML = '';
      images.forEach((url, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lb-thumb' + (i === activeIdx ? ' active' : '');
        btn.innerHTML = `<img src="${escapeHtml(url)}" alt="">`;
        btn.addEventListener('click', () => showSlide(currentArtworkIdx, i));
        lbThumbs.appendChild(btn);
      });
      // Прокрутить активную в зону видимости
      const act = lbThumbs.querySelector('.lb-thumb.active');
      if (act) act.scrollIntoView({ block: 'nearest', inline: 'center' });
    }

    function renderArtwork(art, imageIdx) {
      currentArtwork = art;
      const images = art.images && art.images.length
        ? art.images : [art.image];
      const safeIdx = Math.max(0, Math.min(imageIdx, images.length - 1));
      const mainUrl = images[safeIdx];

      lbImage.classList.remove('loaded');
      lbImage.onload = () => lbImage.classList.add('loaded');
      lbImage.src = mainUrl;
      lbImage.alt = art.title;
      if (lbImage.complete) lbImage.classList.add('loaded');

      renderThumbs(art, safeIdx);

      const nameColor = art.author_has_subscription && art.author_name_color
        ? ` style="color:${escapeHtml(art.author_name_color)}"` : '';
      lbAuthorName.innerHTML =
        `<span${nameColor}>${escapeHtml(art.author_name)}</span>`
        + (art.author_has_subscription
             ? ' <span class="badge-pikme">pikme</span>'
             : '');
      lbAuthorAvatar.style.setProperty('--h', hueOf(art.author_name));
      lbAuthorAvatar.innerHTML = art.author_avatar
        ? `<img src="${escapeHtml(art.author_avatar)}" alt="${escapeHtml(art.author_name)}" class="avatar-img">`
        : escapeHtml(initialOf(art.author_name));

      lbMeta.textContent  = humanizeISO(art.created_at);
      lbTitle.textContent = art.title;

      if (lbDesc) {
        const desc = (art.description || '').trim();
        lbDesc.textContent = desc;
        lbDesc.hidden = !desc;
      }

      lbTags.innerHTML = '';
      (art.tags || []).forEach(t => {
        const s = document.createElement('span');
        s.className = 'tag';
        s.textContent = '#' + t;
        lbTags.appendChild(s);
      });

      lbLikeCount.textContent = art.likes;
      lbLike.classList.toggle('active', !!art.liked_by_me);
      lbCommentCount.textContent = art.comments.length;

      renderComments(art);
    }

    async function loadArtwork(id) {
      if (cache[id]) return cache[id];
      const data = await api(`/artwork/${id}`);
      cache[id] = data.artwork;
      return cache[id];
    }

    async function showSlide(artworkIdx, imageIdx) {
      if (!currentList.length) return;
      artworkIdx = ((artworkIdx % currentList.length) + currentList.length)
                   % currentList.length;
      const id = currentList[artworkIdx];
      try {
        const art = await loadArtwork(id);
        const images = art.images && art.images.length
          ? art.images : [art.image];
        imageIdx = Math.max(0, Math.min(imageIdx, images.length - 1));
        currentArtworkIdx = artworkIdx;
        currentImageIdx   = imageIdx;
        renderArtwork(art, imageIdx);
      } catch (err) {
        toast('Не удалось загрузить работу', 'error');
      }
    }

    async function nextSlide() {
      if (!currentArtwork) return;
      const images = currentArtwork.images && currentArtwork.images.length
        ? currentArtwork.images : [currentArtwork.image];
      if (currentImageIdx < images.length - 1) {
        await showSlide(currentArtworkIdx, currentImageIdx + 1);
      } else {
        await showSlide(currentArtworkIdx + 1, 0);
      }
    }

    async function prevSlide() {
      if (!currentArtwork) return;
      if (currentImageIdx > 0) {
        await showSlide(currentArtworkIdx, currentImageIdx - 1);
      } else {
        const prevIdx = (currentArtworkIdx - 1 + currentList.length)
                        % currentList.length;
        try {
          const prevArt = await loadArtwork(currentList[prevIdx]);
          const prevImages = prevArt.images && prevArt.images.length
            ? prevArt.images : [prevArt.image];
          await showSlide(prevIdx, prevImages.length - 1);
        } catch (err) {
          toast('Не удалось загрузить работу', 'error');
        }
      }
    }

    function collectIds() {
      return [...document.querySelectorAll('[data-id]')]
        .map(el => parseInt(el.dataset.id, 10))
        .filter(Boolean);
    }

        async function openArtwork(artworkId, startImageIdx) {
      currentList = collectIds();
      const idx = currentList.indexOf(artworkId);

      if (idx >= 0) {
        currentArtworkIdx = idx;
      } else {
        // Работа не в текущей ленте — добавляем её в начало списка,
        // чтобы навигация стрелками могла по ней ходить
        currentList = [artworkId, ...currentList];
        currentArtworkIdx = 0;
      }

      currentImageIdx = startImageIdx || 0;
      lightbox.hidden = false;
      lightbox.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
      await showSlide(currentArtworkIdx, currentImageIdx);
    }

    function closeLightbox() {
      lightbox.hidden = true;
      lightbox.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
      currentArtwork = null;
      currentList    = [];
      currentArtworkIdx = 0;
      currentImageIdx   = 0;
    }

    /* ---- Клик по любому изображению карточки ---- */
    document.querySelectorAll('[data-id]').forEach(card => {
      const artworkId = parseInt(card.dataset.id, 10);
      card.querySelectorAll('.art-img').forEach(img => {
        img.addEventListener('click', e => {
          e.preventDefault();
          const idx = parseInt(img.dataset.index || '0', 10);
          openArtwork(artworkId, idx);
        });
      });
    });

    /* ---- Закрытие ---- */
    lightbox.addEventListener('click', e => {
      if (e.target.closest('[data-lb-close]')) closeLightbox();
    });

    if (lbPrev) lbPrev.addEventListener('click', () => prevSlide());
    if (lbNext) lbNext.addEventListener('click', () => nextSlide());

    document.addEventListener('keydown', e => {
      if (lightbox.hidden) return;
      if (e.key === 'Escape')          { e.preventDefault(); closeLightbox(); }
      else if (e.key === 'ArrowLeft')  { e.preventDefault(); prevSlide(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); nextSlide(); }
    });

    /* ---- Лайк ---- */
    if (lbLike) {
      lbLike.addEventListener('click', async () => {
        if (!currentArtwork) return;
        const art  = currentArtwork;
        const prev = parseInt(lbLikeCount.textContent, 10) || 0;
        const newLiked = !art.liked_by_me;

        art.liked_by_me = newLiked;
        art.likes = Math.max(0, prev + (newLiked ? 1 : -1));
        lbLikeCount.textContent = art.likes;
        lbLike.classList.toggle('active', newLiked);
        lbLike.classList.remove('pop');
        void lbLike.offsetWidth;
        if (newLiked) lbLike.classList.add('pop');

        try {
          const data = await api(`/like/${art.id}`, {
            method: 'POST',
            body: JSON.stringify({ liked: newLiked })
          });
          art.likes       = data.likes;
          art.liked_by_me = data.liked;
          lbLikeCount.textContent = data.likes;
          lbLike.classList.toggle('active', data.liked);

          const card = document.querySelector(`[data-id="${art.id}"]`);
          if (card) {
            const cBtn = card.querySelector('[data-action="like"]');
            if (cBtn) {
              cBtn.classList.toggle('active', data.liked);
              const cc = cBtn.querySelector('[data-role="likes"]');
              if (cc) cc.textContent = data.likes;
            }
          }
        } catch (err) {
          art.liked_by_me = !newLiked;
          art.likes = prev;
          lbLikeCount.textContent = prev;
          lbLike.classList.toggle('active', !newLiked);
          toast(isAuthError(err)
            ? 'Войдите, чтобы поставить лайк'
            : 'Не удалось сохранить лайк', 'error');
        }
      });
    }

    if (lbCommentInput) {
      lbCommentInput.addEventListener('focus', () => {
        // Ждем 300 мс, пока выедет клавиатура на телефоне, и скроллим к инпуту
        setTimeout(() => {
          lbCommentInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 300);
      });
    }

    if (lbCommentFocus) {
      lbCommentFocus.addEventListener('click', () => {
        if (lbCommentInput) {
          lbCommentInput.focus();
          // Вызываем скролл принудительно
          setTimeout(() => {
            lbCommentInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 300);
        }
      });
    }

    if (lbCommentForm) {
              lbCommentForm.addEventListener('submit', async e => {
        e.preventDefault();
        if (!currentArtwork) return;
        const text = lbCommentInput.value.trim();
        if (!text || lbCommentInput.disabled) return;

        lbCommentInput.disabled = true;
        try {
          const data = await api(`/comment/${currentArtwork.id}`, {
            method: 'POST',
            body: JSON.stringify({ text })
          });
          const c = data.comment;

          // Сохраняем комментарий с правильными ключами для рендера
          currentArtwork.comments.push({
            id: c.id,
            author_name: c.author,
            author_avatar: c.avatar_url || '',
            author_has_subscription: c.has_subscription,
            author_name_color: c.name_color,
            author_nameplate: c.nameplate,
            text: c.text,
            created_at: c.created_at
          });

          renderComments(currentArtwork);
          lbCommentCount.textContent = currentArtwork.comments.length;
          lbCommentInput.value = '';
          lbComments.scrollTop = lbComments.scrollHeight;

          const card = document.querySelector(`[data-id="${currentArtwork.id}"]`);
          if (card) {
            const cnt = card.querySelector('[data-role="comment-count"]');
            if (cnt) cnt.textContent = currentArtwork.comments.length;
          }
        } catch (err) {
          toast(isAuthError(err)
            ? 'Войдите, чтобы комментировать'
            : 'Не удалось отправить комментарий', 'error');
        } finally {
          lbCommentInput.disabled = false;
          lbCommentInput.focus();
        }
      });
    }
        /* ---- Авто-открытие из email-ссылки (?open=<id>) ---- */
    try {
      const params = new URLSearchParams(window.location.search);
      const openId = parseInt(params.get('open') || '0', 10);
      if (openId > 0) {
        // Даём DOM и обработчикам инициализироваться
        setTimeout(() => openArtwork(openId, 0), 200);
        // Убираем параметр из адресной строки без перезагрузки
        if (window.history && window.history.replaceState) {
          const clean = window.location.pathname
                        + (params.get('sort')
                            ? '?sort=' + params.get('sort')
                            : '');
          window.history.replaceState({}, '', clean || '/');
        }
      }
    } catch (e) { /* в очень старых браузерах URLSearchParams нет — ок */ }
  }

  /* ================= Цвет ника (Pikme+) ================= */
  document.querySelectorAll('[data-name-color]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const color = btn.dataset.nameColor || '';
      btn.disabled = true;
      try {
        await api('/profile/name-color', {
          method: 'POST',
          body: JSON.stringify({ color })
        });
        document.querySelectorAll('[data-name-color]')
          .forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        toast(color ? 'Цвет обновлён' : 'Стандартный цвет');
        setTimeout(() => window.location.reload(), 350);
      } catch (err) {
        if (err.status === 403 || (err.data && err.data.error === 'subscription_required')) {
          toast('Доступно только с Pikme+', 'error');
        } else {
          toast('Не удалось сохранить цвет', 'error');
        }
      } finally {
        btn.disabled = false;
      }
    });
  });

  /* ================= Выбор плашки (Nameplate) ================= */
  const plateModal = document.getElementById('nameplateModal');
  const openPlateBtn = document.getElementById('openNameplateModal');
  const savePlateBtn = document.getElementById('saveNameplate');
  let selectedPlate = '{{ current_user.nameplate if current_user.nameplate else "" }}';

  if (plateModal && openPlateBtn) {
    openPlateBtn.addEventListener('click', () => {
      plateModal.hidden = false;
      document.body.style.overflow = 'hidden';
    });

    plateModal.addEventListener('click', e => {
      if (e.target.closest('[data-plate-close]')) {
        plateModal.hidden = true;
        document.body.style.overflow = '';
      }
    });

    document.querySelectorAll('.plate-option').forEach(opt => {
      opt.addEventListener('click', () => {
        document.querySelectorAll('.plate-option').forEach(o => o.classList.remove('active'));
        opt.classList.add('active');
        selectedPlate = opt.dataset.plate;
      });
    });

    savePlateBtn.addEventListener('click', async () => {
      savePlateBtn.disabled = true;
      try {
        await api('/profile/nameplate', {
          method: 'POST',
          body: JSON.stringify({ plate: selectedPlate })
        });
        toast('Эффект профиля обновлён');
        setTimeout(() => window.location.reload(), 350);
      } catch (err) {
        toast('Не удалось сохранить эффект', 'error');
        savePlateBtn.disabled = false;
      }
    });
  }

  /* ================= Форма обратной связи ================= */
  const contactForm = document.getElementById('contactForm');
  if (contactForm) {
    contactForm.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = contactForm.querySelector('button[type="submit"]');
      const originalText = btn.textContent;

      btn.disabled = true;
      btn.textContent = 'Отправка...';

      const formData = new FormData(contactForm);
      const payload = Object.fromEntries(formData.entries());

      try {
        const res = await api('/contact', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          toast('Сообщение отправлено! Администратор свяжется с вами.');
          contactForm.reset();
        } else {
          toast('Не удалось отправить сообщение', 'error');
        }
      } catch (err) {
        toast('Ошибка сети. Попробуйте позже.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = originalText;
      }
    });
  }

  /* ================= Мессенджер (Чаты) ================= */
  const chatSidebar = document.getElementById('chatSidebar');
  const chatWindow = document.getElementById('chatWindow');
  const chatPlaceholder = document.getElementById('chatPlaceholder');
  const chatActive = document.getElementById('chatActive');
  const chatMessages = document.getElementById('chatMessages');
  const chatForm = document.getElementById('chatForm');
  const chatInput = document.getElementById('chatInput');
  const chatBackBtn = document.getElementById('chatBackBtn');
  const messengerLayout = document.querySelector('.messenger-layout');

  let currentPeerId = null;
  let msgPollInterval = null;

  if (chatSidebar && chatWindow) {
    // 1. Переключение вкладок (Чаты / Пользователи)
    const chatTabs = document.querySelectorAll('.chat-tab');
    const chatLists = document.querySelectorAll('.chat-list');
    chatTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        chatTabs.forEach(t => t.classList.remove('active'));
        chatLists.forEach(l => l.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(tab.dataset.target).classList.add('active');
      });
    });

    // 2. Поиск по списку
    const chatSearch = document.getElementById('chatSearch');
    if (chatSearch) {
      chatSearch.addEventListener('input', e => {
        const query = e.target.value.toLowerCase();
        // Ищем в активном списке
        const activeList = document.querySelector('.chat-list.active');
        if (!activeList) return;
        activeList.querySelectorAll('.chat-item').forEach(item => {
          const name = item.dataset.peerName.toLowerCase();
          item.style.display = name.includes(query) ? 'flex' : 'none';
        });
      });
    }

    // 3. Открытие чата
    function openChat(peerId, peerName, peerAvatar, peerNameplate, peerColor) {
      currentPeerId = peerId;
      messengerLayout.classList.add('chat-open');
      chatPlaceholder.style.display = 'none';
      chatActive.style.display = 'flex';

      const avatarEl = document.getElementById('chatPeerAvatar');
      if (peerAvatar) {
        avatarEl.innerHTML = `<img src="${escapeHtml(peerAvatar)}" alt="${escapeHtml(peerName)}" class="avatar-img">`;
      } else {
        avatarEl.innerHTML = escapeHtml(initialOf(peerName));
      }
      avatarEl.style.setProperty('--h', hueOf(peerName));

      const peerInfo = document.getElementById('chatPeerLink');
      // Очищаем старые классы и применяем новые
      peerInfo.className = 'chat-peer-info nameplate-area';
      if (peerNameplate) peerInfo.classList.add(peerNameplate);

      const nameEl = document.getElementById('chatPeerName');
      nameEl.textContent = peerName;
      nameEl.style.color = peerColor ? peerColor : 'inherit';

      chatMessages.innerHTML = '<div style="text-align:center;color:var(--muted);padding:20px;">Загрузка...</div>';
      loadMessages();

      if (msgPollInterval) clearInterval(msgPollInterval);
      msgPollInterval = setInterval(loadMessages, 3000);

      chatInput.focus();
    }

    function closeChat() {
      messengerLayout.classList.remove('chat-open');
      currentPeerId = null;
      if (msgPollInterval) clearInterval(msgPollInterval);
      if (chatPlaceholder && chatActive) {
        chatPlaceholder.style.display = 'flex';
        chatActive.style.display = 'none';
      }
    }

    // 4. Загрузка сообщений
    async function loadMessages() {
      if (!currentPeerId) return;
      try {
        const data = await api(`/api/chat/${currentPeerId}`, { method: 'GET' });
        if (!data.ok) return;

        const isScrolledToBottom = chatMessages.scrollHeight - chatMessages.scrollTop <= chatMessages.clientHeight + 50;

        chatMessages.innerHTML = '';
        if (data.messages.length === 0) {
          chatMessages.innerHTML = '<div style="text-align:center;color:var(--muted);padding:20px;">Напишите первое сообщение...</div>';
        } else {
          data.messages.forEach(m => {
            const isMine = parseInt(m.sender_id, 10) === parseInt(window.ARTSPACE.userId, 10);
            const time = humanizeISO(m.created_at);
            const bubble = document.createElement('div');
            bubble.className = `msg-bubble ${isMine ? 'mine' : 'theirs'}`;
            bubble.innerHTML = `${escapeHtml(m.text)}<span class="msg-time">${time}</span>`;
            chatMessages.appendChild(bubble);
          });
        }

        // Автоскролл вниз, если пользователь был внизу
        if (isScrolledToBottom) {
          chatMessages.scrollTop = chatMessages.scrollHeight;
        }
      } catch (err) {
        console.error('Ошибка загрузки сообщений', err);
      }
    }

    // 5. Отправка сообщения
    if (chatForm) {
      chatForm.addEventListener('submit', async e => {
        e.preventDefault();
        const text = chatInput.value.trim();
        if (!text || !currentPeerId) return;

        chatInput.value = '';

        try {
          const data = await api(`/api/chat/${currentPeerId}`, {
            method: 'POST',
            body: JSON.stringify({ text })
          });
          if (data.ok) {
            loadMessages(); // Мгновенно обновляем
            chatMessages.scrollTop = chatMessages.scrollHeight;
          }
        } catch (err) {
          toast('Не удалось отправить сообщение', 'error');
          chatInput.value = text; // Возвращаем текст при ошибке
        }
      });
    }

    // 6. Обработка кликов
    document.querySelectorAll('.chat-item').forEach(item => {
      item.addEventListener('click', e => {
        e.preventDefault();
        openChat(
          item.dataset.peerId,
          item.dataset.peerName,
          item.dataset.peerAvatar,
          item.dataset.peerNameplate,
          item.dataset.peerColor
        );
      });
    });

    // 7. Кнопка "Назад" на мобильных
    if (chatBackBtn) {
      chatBackBtn.addEventListener('click', () => {
        messengerLayout.classList.remove('chat-open');
        currentPeerId = null;
        if (msgPollInterval) clearInterval(msgPollInterval);
      });
    }

    // 7.1. Закрытие по ESC (работает на ПК)
    document.addEventListener('keydown', e => {
      // Если открыт лайтбокс, ESC должен закрывать его, а не чат
      const lightbox = document.getElementById('lightbox');
      if (lightbox && !lightbox.hidden) return;

      if (e.key === 'Escape' && currentPeerId) {
        closeChat();
      }
    });

    // 8. Открытие чата из URL (если пришли из профиля: /chats?user=2)
    const urlParams = new URLSearchParams(window.location.search);
    const startUser = urlParams.get('user');
    if (startUser) {
      // Ищем пользователя в списке, чтобы взять его имя
      const targetItem = document.querySelector(`.chat-item[data-peer-id="${startUser}"]`);
      if (targetItem) {
        openChat(targetItem.dataset.peerId, targetItem.dataset.peerName);
      }
    }
  }

    /* ================= Уведомления (Непрочитанные) ================= */
  const unreadBadge = document.getElementById('unreadBadge');

  async function checkUnread() {
    if (!unreadBadge) return;
    try {
      // Если мы на странице чатов и открыт какой-то чат, не спамим запросами
      if (document.querySelector('.messenger-layout') && document.querySelector('.messenger-layout').classList.contains('chat-open')) {
        unreadBadge.style.display = 'none';
        return;
      }

      const res = await fetch('/api/unread');
      if (res.ok) {
        const data = await res.json();
        if (data.ok && data.count > 0) {
          unreadBadge.textContent = data.count > 99 ? '99+' : data.count;
          unreadBadge.style.display = 'inline-block';
        } else {
          unreadBadge.style.display = 'none';
        }
      }
    } catch (err) {}
  }

  // Проверяем каждые 10 секунд
  if (window.location.pathname !== '/chats') {
    setInterval(checkUnread, 10000);
    checkUnread(); // Первый запуск
  }
})();