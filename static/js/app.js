(() => {
  'use strict';

  const cfg = window.ARTSPACE || {};
  const root = document.documentElement;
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
    return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  }
  function hueOf(name) { return [...String(name || 'x')].reduce((s, c) => s + c.charCodeAt(0), 0) % 360; }
  function initialOf(name) { return (String(name || '?').trim().charAt(0) || '?').toUpperCase(); }

  function humanizeISO(iso) {
    if (!iso) return '';
    try {
      const s = iso.endsWith('Z') ? iso : iso + 'Z';
      const dt = new Date(s);
      if (isNaN(dt)) return '';
      const now = new Date();
      const isToday = dt.getDate() === now.getDate() && dt.getMonth() === now.getMonth() && dt.getFullYear() === now.getFullYear();
      const hh = String(dt.getHours()).padStart(2, '0');
      const mm = String(dt.getMinutes()).padStart(2, '0');
      if (isToday) return `${hh}:${mm}`;
      const dd = String(dt.getDate()).padStart(2, '0');
      const mon = String(dt.getMonth() + 1).padStart(2, '0');
      return `${dd}.${mon}.${dt.getFullYear()} ${hh}:${mm}`;
    } catch (e) { return ''; }
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(opts.headers || {}) },
      ...opts
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      const err = new Error((data && data.error) || `HTTP ${res.status}`);
      err.status = res.status; err.data = data; throw err;
    }
    return data;
  }
  const isAuthError = err => err && (err.status === 401 || err.status === 403);

  /* ================= Показать/Скрыть пароль ================= */
  window.togglePassword = function(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (input.type === 'password') {
      input.type = 'text';
      btn.style.color = 'var(--accent)';
    } else {
      input.type = 'password';
      btn.style.color = 'var(--muted)';
    }
  };

  /* ================= Pinch-to-Zoom ================= */
  function setupPinchZoom(imgElement) {
    if (!imgElement) return null;
    let scale = 1, posX = 0, posY = 0, startDist = 0, startScale = 1, startX = 0, startY = 0, isDragging = false;
    function resetZoom() {
      scale = 1; posX = 0; posY = 0;
      imgElement.style.transition = 'none';
      imgElement.style.transform = `scale(1) translate(0px, 0px)`;
      setTimeout(() => { imgElement.style.transition = 'transform 0.1s ease-out'; }, 50);
    }
    imgElement.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        startDist = Math.hypot(e.touches[0].pageX - e.touches[1].pageX, e.touches[0].pageY - e.touches[1].pageY);
        startScale = scale;
      } else if (e.touches.length === 1 && scale > 1) {
        isDragging = true; startX = e.touches[0].pageX - posX; startY = e.touches[0].pageY - posY;
      }
    }, { passive: false });
    imgElement.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const dist = Math.hypot(e.touches[0].pageX - e.touches[1].pageX, e.touches[0].pageY - e.touches[1].pageY);
        scale = Math.max(1, Math.min(startScale * (dist / startDist), 4));
        imgElement.style.transform = `scale(${scale}) translate(${posX}px, ${posY}px)`;
      } else if (e.touches.length === 1 && isDragging && scale > 1) {
        e.preventDefault(); posX = e.touches[0].pageX - startX; posY = e.touches[0].pageY - startY;
        imgElement.style.transform = `scale(${scale}) translate(${posX}px, ${posY}px)`;
      }
    }, { passive: false });
    imgElement.addEventListener('touchend', () => { isDragging = false; if (scale < 1.1) resetZoom(); });
    let lastTap = 0;
    imgElement.addEventListener('touchend', (e) => {
      const currentTime = new Date().getTime(); const tapLength = currentTime - lastTap;
      if (tapLength < 300 && tapLength > 0) {
        e.preventDefault();
        if (scale > 1) { resetZoom(); } else {
          scale = 2.5; imgElement.style.transition = 'transform 0.2s ease';
          imgElement.style.transform = `scale(${scale}) translate(0px, 0px)`;
          setTimeout(() => { imgElement.style.transition = 'transform 0.1s ease-out'; }, 200);
        }
      }
      lastTap = currentTime;
    }, { passive: false });
    return { resetZoom };
  }

  /* ================= Уведомления (бейджи) ================= */
  window.checkUnread = async function() {
    const unreadBadge = document.getElementById('unreadBadge');
    const mobileUnreadBadge = document.getElementById('mobileUnreadBadge');
    const mobileMenuUnreadBadge = document.getElementById('mobileMenuUnreadBadge');
    const notifBadge = document.getElementById('notifBadge');
    if (!unreadBadge && !mobileUnreadBadge && !mobileMenuUnreadBadge && !notifBadge) return;
    try {
      const res = await fetch('/api/unread');
      if (!res.ok) return;
      const data = await res.json();
      const total = (data.messages || 0) + (data.notifications || 0);
      const displayTotal = total > 99 ? '99+' : total;
      if (unreadBadge) { if (total > 0) { unreadBadge.textContent = displayTotal; unreadBadge.style.display = 'inline-block'; } else unreadBadge.style.display = 'none'; }
      if (mobileUnreadBadge) { if (total > 0) { mobileUnreadBadge.textContent = displayTotal; mobileUnreadBadge.style.display = 'inline-block'; } else mobileUnreadBadge.style.display = 'none'; }
      if (mobileMenuUnreadBadge) { if (total > 0) { mobileMenuUnreadBadge.textContent = displayTotal; mobileMenuUnreadBadge.style.display = 'inline-block'; } else mobileMenuUnreadBadge.style.display = 'none'; }
      if (notifBadge) { if (data.notifications > 0) { notifBadge.textContent = data.notifications; notifBadge.style.display = 'inline-block'; } else notifBadge.style.display = 'none'; }
    } catch (err) {}
  };
  if (window.location.pathname !== '/chats') setInterval(window.checkUnread, 15000);
  window.checkUnread();

  /* ================= Тема и Мобильное меню ================= */
  const themeToggle = document.getElementById('themeToggle');
  if (themeToggle) themeToggle.addEventListener('click', () => {
    const current = root.getAttribute('data-theme') || 'light'; const next = current === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next); try { localStorage.setItem('artspace-theme', next); } catch (e) {}
  });

  const mobileMenuBtn = document.getElementById('mobileMenuBtn'), mobileSidebar = document.getElementById('mobileSidebar'), mobileCloseBtn = document.getElementById('mobileCloseBtn'), mobileOverlay = document.getElementById('mobileOverlay');
  if (mobileMenuBtn && mobileSidebar) {
    const toggleMenu = () => { mobileSidebar.classList.toggle('open'); if (mobileOverlay) mobileOverlay.classList.toggle('open'); };
    mobileMenuBtn.addEventListener('click', toggleMenu);
    if (mobileCloseBtn) mobileCloseBtn.addEventListener('click', toggleMenu);
    if (mobileOverlay) mobileOverlay.addEventListener('click', toggleMenu);
  }

  /* ================= Модалка Аватарки ================= */
  const avatarModal = document.getElementById('avatarModal'), avatarModalImg = document.getElementById('avatarModalImg'), avatarDownloadBtn = document.getElementById('avatarDownloadBtn');
  if (avatarModal && avatarModalImg) {
    const avatarZoom = setupPinchZoom(avatarModalImg);
    document.addEventListener('click', e => {
      const targetImg = e.target.closest('.avatar-img');
      if (targetImg && !targetImg.closest('.nav') && !targetImg.classList.contains('chat-media-img')) {
        e.preventDefault(); e.stopPropagation(); avatarModalImg.src = targetImg.src;
        if (avatarDownloadBtn) avatarDownloadBtn.href = targetImg.src; avatarModal.hidden = false;
      }
    });
    const closeModal = () => { avatarModal.hidden = true; if (avatarZoom) avatarZoom.resetZoom(); };
    document.getElementById('avatarModalBackdrop')?.addEventListener('click', closeModal);
    document.getElementById('avatarModalClose')?.addEventListener('click', closeModal);
  }

  /* ================= Модалка Плашек ================= */
  const plateModal = document.getElementById('nameplateModal'), openPlateBtn = document.getElementById('openNameplateModal'), savePlateBtn = document.getElementById('saveNameplate');
  let selectedPlate = '';
  if (plateModal && openPlateBtn) {
    openPlateBtn.addEventListener('click', () => { plateModal.hidden = false; document.body.style.overflow = 'hidden'; });
    plateModal.addEventListener('click', e => { if (e.target.closest('[data-plate-close]')) { plateModal.hidden = true; document.body.style.overflow = ''; } });
    document.querySelectorAll('.plate-option').forEach(opt => {
      opt.addEventListener('click', () => {
        document.querySelectorAll('.plate-option').forEach(o => o.classList.remove('active')); opt.classList.add('active'); selectedPlate = opt.dataset.plate;
      });
    });
    savePlateBtn?.addEventListener('click', async () => {
      savePlateBtn.disabled = true;
      try { await api('/profile/nameplate', { method: 'POST', body: JSON.stringify({ plate: selectedPlate }) }); toast('Сохранено'); setTimeout(() => window.location.reload(), 350); }
      catch (err) { toast('Ошибка', 'error'); savePlateBtn.disabled = false; }
    });
  }

  /* ================= Модалка Чтения Статьи ================= */
  const articleModal = document.getElementById('articleModal');
  if (articleModal) {
    document.querySelectorAll('.read-article-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.getElementById('artModalTitle').textContent = btn.dataset.title;
        document.getElementById('artModalDesc').textContent = btn.dataset.desc;
        const imgWrap = document.getElementById('artModalImage');
        imgWrap.innerHTML = btn.dataset.image ? `<img src="${btn.dataset.image}" style="width:100%; border-radius:12px; max-height:300px; object-fit:cover;">` : '';
        articleModal.hidden = false; document.body.style.overflow = 'hidden';
      });
    });
    const closeArt = () => { articleModal.hidden = true; document.body.style.overflow = ''; };
    document.getElementById('articleModalBackdrop')?.addEventListener('click', closeArt);
    document.getElementById('closeArticleModal')?.addEventListener('click', closeArt);
  }

  /* ================= Галерея Медиа (из чата) ================= */
  const mediaModal = document.getElementById('mediaModal'), mediaModalImg = document.getElementById('mediaModalImg'), mediaModalVideo = document.getElementById('mediaModalVideo'), mediaModalPrev = document.getElementById('mediaModalPrev'), mediaModalNext = document.getElementById('mediaModalNext'), mediaModalDownload = document.getElementById('mediaModalDownload');
  let chatMediaList = [], chatMediaIdx = 0;
  if (mediaModal) {
    const mediaZoom = setupPinchZoom(mediaModalImg);
    const mediaModalThumbs = document.getElementById('mediaModalThumbs');

    function renderMediaThumbs() {
      if (!mediaModalThumbs) return;
      if (chatMediaList.length < 2) {
        mediaModalThumbs.hidden = true;
        mediaModalThumbs.innerHTML = '';
        return;
      }
      mediaModalThumbs.hidden = false;
      mediaModalThumbs.innerHTML = '';

      chatMediaList.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `media-thumb ${idx === chatMediaIdx ? 'active' : ''} ${item.type === 'video' ? 'video' : ''}`;
        // Для видео ставим заглушку (или можно извлечь кадр, но это сложно в JS)
        btn.innerHTML = item.type === 'video'
          ? `<div style="width:100%;height:100%;background:#333;display:flex;align-items:center;justify-content:center;color:#fff;font-size:20px;">🎬</div>`
          : `<img src="${escapeHtml(item.url)}">`;
        btn.addEventListener('click', () => showChatMedia(idx));
        mediaModalThumbs.appendChild(btn);
      });

      const act = mediaModalThumbs.querySelector('.media-thumb.active');
      if (act) act.scrollIntoView({ block: 'nearest', inline: 'center' });
    }

    function showChatMedia(idx) {
      if (!chatMediaList.length) return;
      idx = (idx + chatMediaList.length) % chatMediaList.length;
      chatMediaIdx = idx;
      const item = chatMediaList[idx];
      mediaModalImg.style.display = 'none';
      mediaModalVideo.style.display = 'none';

      if (item.type === 'video') {
        mediaModalVideo.src = item.url;
        mediaModalVideo.style.display = 'block';
        mediaModalVideo.play().catch(()=>{});
      } else {
        mediaModalImg.src = item.url;
        mediaModalImg.style.display = 'block';
      }

      if (mediaModalDownload) {
        mediaModalDownload.href = item.url;
        const ext = item.type === 'video' ? 'mp4' : 'jpg';
        mediaModalDownload.setAttribute('download', `artspace_media_${Date.now()}.${ext}`);
      }

      renderMediaThumbs(); // <--- Вызываем отрисовку миниатюр

      if (chatMediaList.length > 1) {
        mediaModalPrev.style.display = 'block'; mediaModalNext.style.display = 'block';
      } else {
        mediaModalPrev.style.display = 'none'; mediaModalNext.style.display = 'none';
      }
    }
    document.addEventListener('click', e => {
      const target = e.target.closest('.chat-media-img, .video-expand-icon');
      if (target) {
        e.preventDefault(); const bubble = target.closest('.msg-bubble'); if (!bubble) return;
        chatMediaList = []; const mediaElements = bubble.querySelectorAll('.chat-media-img, .video-wrapper video'); let clickedIdx = 0;
        mediaElements.forEach((el, i) => {
          if (el.tagName === 'VIDEO') chatMediaList.push({ url: el.src, type: 'video' }); else chatMediaList.push({ url: el.src, type: 'image' });
          if (target.classList.contains('video-expand-icon') && target.closest('.video-wrapper').contains(el)) clickedIdx = i;
          if (el === target) clickedIdx = i;
        });
        mediaModal.hidden = false; document.body.style.overflow = 'hidden'; showChatMedia(clickedIdx);
      }
    });
    mediaModal.addEventListener('click', e => { if (e.target.closest('#mediaModalBackdrop') || e.target.closest('#mediaModalClose')) { mediaModal.hidden = true; mediaModalVideo.pause(); document.body.style.overflow = ''; if (mediaZoom) mediaZoom.resetZoom(); } });
    mediaModalPrev.addEventListener('click', (e) => { e.stopPropagation(); showChatMedia(chatMediaIdx - 1); });
    mediaModalNext.addEventListener('click', (e) => { e.stopPropagation(); showChatMedia(chatMediaIdx + 1); });
    document.addEventListener('keydown', e => {
      if (!mediaModal.hidden) {
        if (e.key === 'Escape') { mediaModal.hidden = true; mediaModalVideo.pause(); document.body.style.overflow = ''; if (mediaZoom) mediaZoom.resetZoom(); }
        if (e.key === 'ArrowLeft') showChatMedia(chatMediaIdx - 1);
        if (e.key === 'ArrowRight') showChatMedia(chatMediaIdx + 1);
      }
    });
        // Свайпы для галереи чата
    let mediaTouchStartX = 0;
    let mediaTouchEndX = 0;

    mediaModal.addEventListener('touchstart', e => {
      if (e.touches.length > 1) return;
      mediaTouchStartX = e.changedTouches[0].screenX;
    }, { passive: true });

    mediaModal.addEventListener('touchend', e => {
      if (e.touches.length > 0) return;
      mediaTouchEndX = e.changedTouches[0].screenX;
      handleMediaSwipe();
    }, { passive: true });

    function handleMediaSwipe() {
      const threshold = 50;
      if (mediaTouchEndX < mediaTouchStartX - threshold) {
        showChatMedia(chatMediaIdx + 1); // Свайп влево
      }
      if (mediaTouchEndX > mediaTouchStartX + threshold) {
        showChatMedia(chatMediaIdx - 1); // Свайп вправо
      }
    }
  }

  /* ================= Профиль: Формы ================= */
  const avatarForm = document.getElementById('avatarForm');
  if (avatarForm) avatarForm.addEventListener('submit', async e => { e.preventDefault(); try { const fd = new FormData(avatarForm); const res = await fetch(avatarForm.action, { method: 'POST', body: fd }); if (!res.ok) throw new Error(); window.location.reload(); } catch (err) { toast('Ошибка', 'error'); } });
  const bannerForm = document.getElementById('bannerForm');
  if (bannerForm) bannerForm.addEventListener('submit', async e => { e.preventDefault(); try { const fd = new FormData(bannerForm); const res = await fetch(bannerForm.action, { method: 'POST', body: fd }); if (!res.ok) throw new Error(); window.location.reload(); } catch (err) { toast('Ошибка', 'error'); } });
  document.querySelectorAll('[data-avatar-preset]').forEach(btn => { btn.addEventListener('click', async () => { try { await api('/profile/avatar', { method: 'POST', body: JSON.stringify({ url: btn.dataset.avatarPreset }) }); window.location.reload(); } catch (err) { toast('Ошибка', 'error'); } }); });

  /* ================= Утилита: Создание узла комментария ================= */
  function createCommentNode(c) {
    const node = document.createElement('div'); node.className = 'comment'; node.dataset.commentId = c.id; node.dataset.authorId = c.author_id;
    const plateClass = c.nameplate ? `nameplate-area ${c.nameplate}` : 'nameplate-area';
    const avatarHtml = c.avatar_url ? `<img src="${escapeHtml(c.avatar_url)}" class="avatar-img">` : escapeHtml(initialOf(c.author));
    const colorStyle = c.name_color ? `style="color:${escapeHtml(c.name_color)}"` : '';
    const badge = c.has_subscription ? `<span class="badge-pikme">pikme</span>` : '';
    let replyHtml = '';
    if (c.reply_to) {
        replyHtml = `
          <div class="comment-reply-block" data-reply-id="${c.reply_to.id || ''}">
            <span style="font-weight:bold; color:var(--accent)">${escapeHtml(c.reply_to.author)}</span>:
            ${escapeHtml(c.reply_to.text).substring(0, 50)}...
          </div>`;
    }
    node.innerHTML = `
      <div class="${plateClass}" style="align-items: flex-start;">
        <div class="avatar sm" style="--h:${hueOf(c.author)}">${avatarHtml}</div>
        <div class="comment-body">
          <div class="comment-head">
            <span class="comment-author" ${colorStyle}>${escapeHtml(c.author)}</span> ${badge}
            <span class="comment-time">${humanizeISO(c.created_at)}</span>
          </div>
          ${replyHtml}
          <div class="comment-text">${escapeHtml(c.text)}</div>
        </div>
      </div>`;
    return node;
  }

  /* ================= Лента: Лайки и Комментарии ================= */
  let replyToCommentId = null;
  let editingCommentId = null;
  const iconSend = `<span class="ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg></span>`;
  const iconCheck = `<span class="ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>`;

  document.querySelectorAll('[data-action="like"]').forEach(btn => {
    const card = btn.closest('[data-id]'); if (!card) return;
    const id = card.dataset.id; const countEl = btn.querySelector('[data-role="likes"]'); let liked = btn.classList.contains('active'); let busy = false;
    btn.addEventListener('click', async () => {
      if (busy) return; busy = true; const prev = parseInt(countEl.textContent, 10) || 0; liked = !liked;
      countEl.textContent = Math.max(0, prev + (liked ? 1 : -1)); btn.classList.toggle('active', liked);
      try {
        const data = await api(`/like/${id}`, { method: 'POST', body: JSON.stringify({ liked }) });
        if (typeof data.likes === 'number') countEl.textContent = data.likes;
        if (data.liked !== undefined) { liked = !!data.liked; btn.classList.toggle('active', liked); }
      } catch (err) { liked = !liked; countEl.textContent = prev; btn.classList.toggle('active', liked); toast('Ошибка', 'error'); } finally { busy = false; }
    });
  });

  document.querySelectorAll('[data-action="comment"]').forEach(form => {
    const card = form.closest('[data-id]'); if (!card) return;
    const id = card.dataset.id; const input = form.querySelector('.comment-input'); const list = card.querySelector('[data-role="comments"]'); const counter = card.querySelector('[data-role="comment-count"]'); const replyPreview = form.parentElement.querySelector('.comment-reply-preview'); const btn = form.querySelector('.send');

    form.addEventListener('submit', async e => {
      e.preventDefault(); const text = input.value.trim(); if (!text || input.disabled) return;
      input.disabled = true;

      if (editingCommentId) {
          try {
              await api(`/comment/${editingCommentId}/edit`, { method: 'POST', body: JSON.stringify({ text }) });
              const comment = document.querySelector(`.comment[data-comment-id="${editingCommentId}"]`);
              if (comment) comment.querySelector('.comment-text').textContent = text;
              toast('Сохранено'); input.value = ''; input.classList.remove('editing'); if(btn) btn.innerHTML = iconSend; editingCommentId = null;
          } catch (err) { toast('Ошибка', 'error'); } finally { input.disabled = false; }
          return;
      }

      try {
        const data = await api(`/comment/${id}`, { method: 'POST', body: JSON.stringify({ text, reply_to_id: replyToCommentId }) });
        const c = data.comment;
        list.querySelector('.no-comments')?.remove(); list.appendChild(createCommentNode(c)); list.scrollTop = list.scrollHeight;
        if (counter) counter.textContent = (parseInt(counter.textContent, 10) || 0) + 1;
        input.value = ''; replyToCommentId = null; if (replyPreview) replyPreview.style.display = 'none';
      } catch (err) { toast(isAuthError(err) ? 'Войдите, чтобы комментировать' : 'Ошибка', 'error'); } finally { input.disabled = false; input.focus(); }
    });
  });

  document.querySelectorAll('[data-action="focus-comment"]').forEach(btn => { btn.addEventListener('click', () => btn.closest('[data-id]')?.querySelector('.comment-input')?.focus()); });

  /* ================= Контекстное меню (Комментарии) ================= */
  let contextCommentId = null;
  const commentContextMenu = document.getElementById('commentContextMenu');

  function showCommentContextMenu(x, y, comment) {
      contextCommentId = comment.dataset.commentId;
      const authorId = comment.dataset.authorId;
      const isMine = parseInt(authorId, 10) === parseInt(cfg.userId, 10);

      document.getElementById('ctxCommentEditBtn').style.display = isMine ? 'flex' : 'none';
      document.getElementById('ctxCommentDeleteBtn').style.display = isMine ? 'flex' : 'none';

      const menuW = 160, menuH = 140;
      let posX = x, posY = y;
      if (posX + menuW > window.innerWidth) posX = window.innerWidth - menuW - 10;
      if (posY + menuH > window.innerHeight) posY = window.innerHeight - menuH - 10;

      commentContextMenu.style.display = 'flex';
      commentContextMenu.style.left = posX + 'px'; commentContextMenu.style.top = posY + 'px';
  }

  document.addEventListener('contextmenu', e => {
      const comment = e.target.closest('.comment');
      if (comment && commentContextMenu) { e.preventDefault(); showCommentContextMenu(e.clientX, e.clientY, comment); }
  });

  let touchTimerComment;
  document.addEventListener('touchstart', e => {
    const comment = e.target.closest('.comment');
    if (comment && commentContextMenu) {
      touchTimerComment = setTimeout(() => { showCommentContextMenu(e.touches[0].clientX, e.touches[0].clientY, comment); }, 500);
    }
  }, { passive: true });
  document.addEventListener('touchend', () => clearTimeout(touchTimerComment));
  document.addEventListener('touchmove', () => clearTimeout(touchTimerComment));

  document.addEventListener('click', e => {
      if (commentContextMenu && !e.target.closest('#commentContextMenu') && e.type !== 'contextmenu') commentContextMenu.style.display = 'none';

      if (e.target.closest('.cancel-reply-btn')) {
          replyToCommentId = null;
          const preview = e.target.closest('.comment-reply-preview');
          if (preview) preview.style.display = 'none';
      }

      const replyBlock = e.target.closest('.comment-reply-block');
      if (replyBlock) {
          e.preventDefault(); const targetId = replyBlock.dataset.replyId; if (!targetId) return;
          const targetComment = document.querySelector(`.comment[data-comment-id="${targetId}"]`);
          if (targetComment) {
              targetComment.scrollIntoView({ behavior: 'smooth', block: 'center' }); targetComment.classList.add('highlight-comment');
              setTimeout(() => targetComment.classList.remove('highlight-comment'), 2000);
          } else toast('Исходный комментарий не найден', 'error');
      }
  });

  document.getElementById('ctxCommentReplyBtn')?.addEventListener('click', () => {
      const comment = document.querySelector(`.comment[data-comment-id="${contextCommentId}"]`);
      if (comment) {
          const author = comment.querySelector('.comment-author').textContent; const text = comment.querySelector('.comment-text').textContent;
          const form = comment.closest('.card-body')?.querySelector('.comment-form') || document.getElementById('lbCommentForm');

          if (form) {
              editingCommentId = null;
              document.querySelectorAll('.comment-input').forEach(inp => { inp.classList.remove('editing'); inp.value = ''; });
              document.querySelectorAll('.send').forEach(b => b.innerHTML = iconSend);

              let preview = form.parentElement.querySelector('.comment-reply-preview');
              if (!preview) {
                  preview = document.createElement('div'); preview.className = 'comment-reply-preview';
                  preview.innerHTML = '<div class="reply-content"><span class="reply-author"></span><span class="reply-text"></span></div><button type="button" class="cancel-reply-btn">×</button>';
                  form.parentElement.insertBefore(preview, form);
              }
              preview.querySelector('.reply-author').textContent = author; preview.querySelector('.reply-text').textContent = text; preview.style.display = 'flex';
              form.querySelector('input').focus(); replyToCommentId = contextCommentId;
          }
      }
      commentContextMenu.style.display = 'none';
  });

  document.getElementById('ctxCommentEditBtn')?.addEventListener('click', () => {
      const comment = document.querySelector(`.comment[data-comment-id="${contextCommentId}"]`);
      if (!comment) return;

      replyToCommentId = null;
      document.querySelectorAll('.comment-reply-preview').forEach(p => p.style.display = 'none');

      const text = comment.querySelector('.comment-text').textContent;
      const form = comment.closest('.card-body')?.querySelector('.comment-form') || document.getElementById('lbCommentForm');

      if (form) {
          const input = form.querySelector('.comment-input'); const btn = form.querySelector('.send');
          editingCommentId = contextCommentId; input.value = text; input.classList.add('editing'); if(btn) btn.innerHTML = iconCheck;
          input.focus(); input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      commentContextMenu.style.display = 'none';
  });

  document.getElementById('ctxCommentDeleteBtn')?.addEventListener('click', async () => {
      if (!confirm('Удалить комментарий?')) return;
      try {
          await api(`/comment/${contextCommentId}/delete`, { method: 'POST' });
          const comment = document.querySelector(`.comment[data-comment-id="${contextCommentId}"]`);
          if (comment) {
              const card = comment.closest('[data-id]'); comment.remove();
              if (card) { const cnt = card.querySelector('[data-role="comment-count"]'); if (cnt) cnt.textContent = Math.max(0, (parseInt(cnt.textContent, 10) || 0) - 1); }
          }
          toast('Удалено');
      } catch (err) { toast('Ошибка', 'error'); }
      commentContextMenu.style.display = 'none';
  });

  /* ================= Подписка и Админка ================= */
  document.querySelectorAll('[data-action="follow"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const userId = btn.dataset.userId; const following = btn.dataset.following === '1'; if (!userId) return;
      btn.disabled = true;
      try {
        const data = await api(`/follow/${userId}`, { method: 'POST', body: JSON.stringify({ follow: !following }) });
        const now = !!data.following; btn.dataset.following = now ? '1' : '0'; btn.textContent = now ? 'Отписаться' : 'Подписаться';
        btn.classList.toggle('active', now); btn.classList.toggle('btn-primary', !now);
        const counter = document.querySelector('[data-role="followers-count"]'); if (counter && typeof data.followers === 'number') counter.textContent = data.followers;
        toast(now ? 'Вы подписались' : 'Вы отписались');
      } catch (err) { toast('Ошибка', 'error'); } finally { btn.disabled = false; }
    });
  });

  document.addEventListener('click', async e => {
    const delPost = e.target.closest('[data-action="delete-post"]');
    if (delPost) {
      const card = delPost.closest('[data-id]'); if (!card) return; if (!confirm('Удалить работу?')) return;
      try { await api(`/delete/${card.dataset.id}`, { method: 'POST' }); card.remove(); toast('Удалено'); } catch (err) { toast('Ошибка', 'error'); } return;
    }

    const delMat = e.target.closest('[data-action="delete-material"]');
    if (delMat) {
      const id = delMat.dataset.materialId; if (!confirm('Удалить материал?')) return;
      try { await api(`/learn/${id}/delete`, { method: 'POST' }); delMat.closest('[data-material-id]').remove(); toast('Удалено'); } catch (err) { toast('Ошибка', 'error'); } return;
    }

    const adminAvatar = e.target.closest('[data-action="admin-clear-avatar"]');
    if (adminAvatar) {
      const userId = adminAvatar.dataset.userId; if (!confirm('Удалить аватар?')) return;
      try { await api(`/admin/user/${userId}/clear-avatar`, { method: 'POST' }); document.querySelector('.profile-avatar').innerHTML = ''; adminAvatar.remove(); toast('Удалён'); } catch (err) { toast('Ошибка', 'error'); } return;
    }
    const adminBanner = e.target.closest('[data-action="admin-clear-banner"]');
    if (adminBanner) {
      const userId = adminBanner.dataset.userId; if (!confirm('Удалить баннер?')) return;
      try { await api(`/admin/user/${userId}/clear-banner`, { method: 'POST' }); document.querySelector('.banner').style.backgroundImage = ''; adminBanner.remove(); toast('Удалён'); } catch (err) { toast('Ошибка', 'error'); } return;
    }
    const adminToggleSub = e.target.closest('[data-action="admin-toggle-subscription"]');
    if (adminToggleSub) {
      const userId = adminToggleSub.dataset.userId; const isCurrently = adminToggleSub.dataset.hasSub === '1'; if (!confirm(isCurrently ? 'Отключить Pikme+?' : 'Включить Pikme+?')) return;
      try { const data = await api(`/admin/user/${userId}/toggle-subscription`, { method: 'POST' }); adminToggleSub.dataset.hasSub = data.has_subscription ? '1' : '0'; adminToggleSub.textContent = data.has_subscription ? 'Отключить Pikme+' : 'Включить Pikme+'; setTimeout(() => window.location.reload(), 400); } catch (err) { toast('Ошибка', 'error'); } return;
    }
    const adminToggleAdmin = e.target.closest('[data-action="admin-toggle-admin"]');
    if (adminToggleAdmin) {
      const userId = adminToggleAdmin.dataset.userId; const isCurrently = adminToggleAdmin.dataset.isAdmin === '1'; if (!confirm(isCurrently ? 'Забрать права админа?' : 'Выдать права админа?')) return;
      try { const data = await api(`/admin/user/${userId}/toggle-admin`, { method: 'POST' }); adminToggleAdmin.dataset.isAdmin = data.is_admin ? '1' : '0'; adminToggleAdmin.textContent = data.is_admin ? 'Забрать права админа' : 'Выдать права админа'; setTimeout(() => window.location.reload(), 400); } catch (err) { toast(err.status === 400 ? 'Нельзя забрать у себя' : 'Ошибка', 'error'); } return;
    }
    const adminDelUser = e.target.closest('[data-action="admin-delete-user"]');
    if (adminDelUser) {
      const userId = adminDelUser.dataset.userId;
      if (!confirm('ВНИМАНИЕ! Вы уверены, что хотите ПОЛНОСТЬЮ удалить пользователя и все его работы?')) return;
      try {
        await api(`/admin/user/${userId}/delete`, { method: 'POST' });
        toast('Пользователь удалён');
        setTimeout(() => window.location.href = '/feed', 1000);
      } catch (err) {
        toast(err.status === 400 ? 'Нельзя удалить самого себя' : 'Ошибка удаления', 'error');
      }
      return;
    }
  });

  /* ================= Лайтбокс ================= */
  const lightbox = document.getElementById('lightbox');
  let openLightboxByIdFunc = null;

  if (lightbox) {
    const lbImage = document.getElementById('lbImage'), lbAuthorName = document.getElementById('lbAuthorName'), lbAuthorAvatar = document.getElementById('lbAuthorAvatar'), lbAuthorLink = document.getElementById('lbAuthorLink'), lbTitle = document.getElementById('lbTitle'), lbDesc = document.getElementById('lbDesc'), lbTags = document.getElementById('lbTags'), lbLike = document.getElementById('lbLike'), lbLikeCount = document.getElementById('lbLikeCount'), lbComments = document.getElementById('lbComments'), lbPrev = lightbox.querySelector('[data-lb-prev]'), lbNext = lightbox.querySelector('[data-lb-next]'), lbThumbs = document.getElementById('lbThumbs');
    let currentList = [], currentArtworkIdx = 0, currentImageIdx = 0, currentArtwork = null;
    const lbZoom = setupPinchZoom(lbImage);
    const collectIds = () => [...document.querySelectorAll('[data-id]')].map(el => parseInt(el.dataset.id, 10)).filter(Boolean);

    function closeLightbox() {
        lightbox.hidden = true; document.body.style.overflow = ''; currentArtwork = null;
        if (lbZoom) lbZoom.resetZoom();
        replyToCommentId = null;
        document.querySelectorAll('.comment-reply-preview').forEach(p => p.style.display = 'none');
    }

    function renderThumbs(art, activeIdx) {
      if (!lbThumbs) return;
      const images = art.images && art.images.length ? art.images : [art.image];
      if (images.length < 2) { lbThumbs.hidden = true; lbThumbs.innerHTML = ''; return; }

      lbThumbs.hidden = false;
      lbThumbs.innerHTML = '';
      images.forEach((url, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lb-thumb' + (i === activeIdx ? ' active' : '');
        btn.innerHTML = `<img src="${escapeHtml(url)}">`;
        btn.addEventListener('click', () => showSlide(currentArtworkIdx, i));
        lbThumbs.appendChild(btn);
      });
      const act = lbThumbs.querySelector('.lb-thumb.active');
      if (act) act.scrollIntoView({ block: 'nearest', inline: 'center' });
    }

    async function showSlide(artIdx, imgIdx, scrollToCommentId = null) {
      if (!currentList.length) return; artIdx = ((artIdx % currentList.length) + currentList.length) % currentList.length;
      try {
        const data = await api(`/artwork/${currentList[artIdx]}`); const art = data.artwork; const images = art.images && art.images.length ? art.images : [art.image];
        imgIdx = Math.max(0, Math.min(imgIdx, images.length - 1)); currentArtworkIdx = artIdx; currentImageIdx = imgIdx; currentArtwork = art;
        if (lbImage) lbImage.src = images[imgIdx]; if (lbTitle) lbTitle.textContent = art.title; renderThumbs(art, imgIdx);
        if (lbAuthorName) lbAuthorName.innerHTML = `<span style="${art.author_name_color ? 'color:'+art.author_name_color : ''}">${escapeHtml(art.author_name)}</span>` + (art.author_has_subscription ? ' <span class="badge-pikme">pikme</span>' : '');
        if (lbAuthorAvatar) { lbAuthorAvatar.style.setProperty('--h', hueOf(art.author_name)); lbAuthorAvatar.innerHTML = art.author_avatar ? `<img src="${escapeHtml(art.author_avatar)}" class="avatar-img">` : escapeHtml(initialOf(art.author_name)); }
        if (lbAuthorLink) lbAuthorLink.href = `/artist/${art.author_id}`;
        if (lbDesc) { lbDesc.textContent = art.description || ''; lbDesc.hidden = !art.description; }
        if (lbTags) { lbTags.innerHTML = ''; (art.tags || []).forEach(t => { const s = document.createElement('span'); s.className = 'tag'; s.textContent = '#' + t; lbTags.appendChild(s); }); }
        if (lbLikeCount) lbLikeCount.textContent = art.likes; if (lbLike) lbLike.classList.toggle('active', !!art.liked_by_me);
        if (lbComments) {
            lbComments.innerHTML = '';
            if (!art.comments || !art.comments.length) lbComments.innerHTML = '<div class="no-comments">Пока нет комментариев — будьте первым!</div>';
            else art.comments.forEach(c => { lbComments.appendChild(createCommentNode(c)); });
        }

        if (scrollToCommentId) {
            setTimeout(() => {
                const target = lbComments.querySelector(`.comment[data-comment-id="${scrollToCommentId}"]`);
                if (target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    target.classList.add('highlight-comment');
                    setTimeout(() => target.classList.remove('highlight-comment'), 2000);
                }
            }, 200);
        }
      } catch (e) { toast('Ошибка загрузки', 'error'); }
    }

    async function nextSlide() {
      if (!currentArtwork) return; const images = currentArtwork.images && currentArtwork.images.length ? currentArtwork.images : [currentArtwork.image];
      if (currentImageIdx < images.length - 1) await showSlide(currentArtworkIdx, currentImageIdx + 1); else await showSlide(currentArtworkIdx + 1, 0);
    }

    async function prevSlide() {
      if (!currentArtwork) return;
      if (currentImageIdx > 0) await showSlide(currentArtworkIdx, currentImageIdx - 1);
      else {
        const prevIdx = (currentArtworkIdx - 1 + currentList.length) % currentList.length;
        try { const prevArt = await api(`/artwork/${currentList[prevIdx]}`); const prevImages = prevArt.artwork.images && prevArt.artwork.images.length ? prevArt.artwork.images : [prevArt.artwork.image]; await showSlide(prevIdx, prevImages.length - 1); } catch (err) { toast('Ошибка', 'error'); }
      }
    }

    openLightboxByIdFunc = async function(artId, commentId = null) {
        currentList = [artId]; currentArtworkIdx = 0; currentImageIdx = 0;
        lightbox.hidden = false; document.body.style.overflow = 'hidden';
        await showSlide(0, 0, commentId);
    };

    document.querySelectorAll('.art-img').forEach(img => {
      img.addEventListener('click', e => {
        e.preventDefault(); const card = img.closest('[data-id]'); if (!card) return;
        currentList = collectIds(); const id = parseInt(card.dataset.id, 10); const idx = currentList.indexOf(id); const imgIndex = parseInt(img.dataset.index || '0', 10);
        lightbox.hidden = false; document.body.style.overflow = 'hidden'; showSlide(idx >= 0 ? idx : 0, imgIndex);
      });
    });

    lightbox.addEventListener('click', e => { if (e.target.closest('[data-lb-close]')) closeLightbox(); });
    if (lbPrev) lbPrev.addEventListener('click', () => prevSlide()); if (lbNext) lbNext.addEventListener('click', () => nextSlide());
    document.addEventListener('keydown', e => { if (lightbox.hidden) return; if (e.key === 'Escape') closeLightbox(); if (e.key === 'ArrowLeft') prevSlide(); if (e.key === 'ArrowRight') nextSlide(); });

        // Свайпы для лайтбокса
    let lbTouchStartX = 0;
    let lbTouchEndX = 0;

    lightbox.addEventListener('touchstart', e => {
      // Игнорируем свайп, если картинка увеличена (чтобы не мешать перетаскиванию)
      if (e.touches.length > 1) return;
      lbTouchStartX = e.changedTouches[0].screenX;
    }, { passive: true });

    lightbox.addEventListener('touchend', e => {
      if (e.touches.length > 0) return;
      lbTouchEndX = e.changedTouches[0].screenX;
      handleLbSwipe();
    }, { passive: true });

    function handleLbSwipe() {
      const threshold = 50; // Минимальная длина свайпа
      if (lbTouchEndX < lbTouchStartX - threshold) {
        nextSlide(); // Свайп влево
      }
      if (lbTouchEndX > lbTouchStartX + threshold) {
        prevSlide(); // Свайп вправо
      }
    }

    if (lbLike) {
      lbLike.addEventListener('click', async () => {
        if (!currentArtwork) return; const art = currentArtwork, prev = parseInt(lbLikeCount.textContent, 10) || 0, newLiked = !art.liked_by_me;
        art.liked_by_me = newLiked; art.likes = Math.max(0, prev + (newLiked ? 1 : -1)); lbLikeCount.textContent = art.likes; lbLike.classList.toggle('active', newLiked);
        try {
          const data = await api(`/like/${art.id}`, { method: 'POST', body: JSON.stringify({ liked: newLiked }) });
          art.likes = data.likes; art.liked_by_me = data.liked; lbLikeCount.textContent = data.likes; lbLike.classList.toggle('active', data.liked);
          const card = document.querySelector(`[data-id="${art.id}"]`); if (card) { const cBtn = card.querySelector('[data-action="like"]'); if (cBtn) { cBtn.classList.toggle('active', data.liked); const cc = cBtn.querySelector('[data-role="likes"]'); if (cc) cc.textContent = data.likes; } }
        } catch (err) { art.liked_by_me = !newLiked; art.likes = prev; lbLikeCount.textContent = prev; lbLike.classList.toggle('active', !newLiked); toast('Ошибка', 'error'); }
      });
    }

    const lbCommentForm = document.getElementById('lbCommentForm'), lbCommentInput = document.getElementById('lbCommentInput'), lbSendBtn = lbCommentForm?.querySelector('.send');
    if (lbCommentForm && lbCommentInput) {
      lbCommentForm.addEventListener('submit', async e => {
        e.preventDefault(); if (!currentArtwork) return; const text = lbCommentInput.value.trim(); if (!text) return;
        lbCommentInput.disabled = true;

        if (editingCommentId) {
            try {
                await api(`/comment/${editingCommentId}/edit`, { method: 'POST', body: JSON.stringify({ text }) });
                toast('Сохранено'); lbCommentInput.value = ''; lbCommentInput.classList.remove('editing'); if (lbSendBtn) lbSendBtn.innerHTML = iconSend; editingCommentId = null; showSlide(currentArtworkIdx, currentImageIdx);
            } catch (err) { toast('Ошибка', 'error'); } finally { lbCommentInput.disabled = false; }
            return;
        }

        try {
          await api(`/comment/${currentArtwork.id}`, { method: 'POST', body: JSON.stringify({ text, reply_to_id: replyToCommentId }) });
          lbCommentInput.value = ''; replyToCommentId = null; const prev = lbCommentForm.parentElement.querySelector('.comment-reply-preview'); if (prev) prev.style.display = 'none'; showSlide(currentArtworkIdx, currentImageIdx);
        } catch (err) { toast('Ошибка', 'error'); } finally { lbCommentInput.disabled = false; lbCommentInput.focus(); }
      });
    }
  }

  document.addEventListener('click', e => { const thumbBtn = e.target.closest('.notif-thumb-btn'); if (thumbBtn && openLightboxByIdFunc) { e.preventDefault(); const artId = parseInt(thumbBtn.dataset.id, 10); const commentId = thumbBtn.dataset.comment || null; openLightboxByIdFunc(artId, commentId); } });

  /* ================= Мессенджер ================= */
  const messengerLayout = document.querySelector('.messenger-layout');
  if (messengerLayout) {
    const chatPlaceholder = document.getElementById('chatPlaceholder'), chatActive = document.getElementById('chatActive'), chatMessages = document.getElementById('chatMessages'), chatForm = document.getElementById('chatForm'), chatInput = document.getElementById('chatInput'), chatFile = document.getElementById('chatFile'), chatFilePreview = document.getElementById('chatFilePreview'), notifFeed = document.getElementById('notifFeed'), scrollBtn = document.getElementById('scrollToBottomBtn'), scrollUnreadCount = document.getElementById('scrollUnreadCount'), replyPreviewBar = document.getElementById('replyPreviewBar'), replyPreviewAuthor = document.getElementById('replyPreviewAuthor'), replyPreviewText = document.getElementById('replyPreviewText'), msgContextMenu = document.getElementById('msgContextMenu'), editPreviewBar = document.getElementById('editPreviewBar'), editPreviewText = document.getElementById('editPreviewText');
    let currentPeerId = null, msgPollInterval = null, activeUnreadId = null, lastReadId = 0, observer = null, pendingFiles = [], lastRenderedMsgId = 0, replyToId = null, contextMsgId = null, editingMsgId = null, editingOldText = '';
    const chatIconSend = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>`;
    const chatIconCheck = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

    const chatTabs = document.querySelectorAll('.chat-tab'), chatLists = document.querySelectorAll('.chat-list');
    chatTabs.forEach(tab => { tab.addEventListener('click', () => { chatTabs.forEach(t => t.classList.remove('active')); chatLists.forEach(l => l.classList.remove('active')); tab.classList.add('active'); document.getElementById(tab.dataset.target).classList.add('active'); }); });

    function showScreen(screen) {
      if (chatPlaceholder) chatPlaceholder.style.display = screen === 'placeholder' ? 'flex' : 'none';
      if (chatActive) chatActive.style.display = screen === 'chat' ? 'flex' : 'none';
      if (notifFeed) notifFeed.style.display = screen === 'notifications' ? 'flex' : 'none';
      if (screen === 'chat') messengerLayout.classList.add('chat-open'); else messengerLayout.classList.remove('chat-open');
      if (screen === 'notifications') messengerLayout.classList.add('notif-open'); else messengerLayout.classList.remove('notif-open');
    }

    function updateBadges(totalMsgs, notifs) {
      const navBadge = document.getElementById('unreadBadge'), mobileUnreadBadge = document.getElementById('mobileUnreadBadge'), mobileMenuUnreadBadge = document.getElementById('mobileMenuUnreadBadge'), notifBadge = document.getElementById('notifBadge');
      const total = (totalMsgs || 0) + (notifs || 0); const displayTotal = total > 99 ? '99+' : total;
      if (navBadge) { if (total > 0) { navBadge.textContent = displayTotal; navBadge.style.display = 'inline-block'; } else navBadge.style.display = 'none'; }
      if (mobileUnreadBadge) { if (total > 0) { mobileUnreadBadge.textContent = displayTotal; mobileUnreadBadge.style.display = 'inline-block'; } else mobileUnreadBadge.style.display = 'none'; }
      if (mobileMenuUnreadBadge) { if (total > 0) { mobileMenuUnreadBadge.textContent = displayTotal; mobileMenuUnreadBadge.style.display = 'inline-block'; } else mobileMenuUnreadBadge.style.display = 'none'; }
      if (notifBadge) { if (notifs > 0) { notifBadge.textContent = notifs; notifBadge.style.display = 'inline-block'; } else notifBadge.style.display = 'none'; }
    }

    function setupObserver() {
      if (observer) observer.disconnect();
      observer = new IntersectionObserver((entries) => {
        let maxVisibleId = 0;
        entries.forEach(entry => { if (entry.isIntersecting && entry.target.dataset.isRead === "0") { const id = parseInt(entry.target.dataset.msgId, 10); if (id > maxVisibleId) maxVisibleId = id; } });
        if (maxVisibleId > lastReadId && currentPeerId) { lastReadId = maxVisibleId; markReadUntil(currentPeerId, maxVisibleId); }
      }, { root: chatMessages, threshold: 0.1 });
    }

    async function markReadUntil(peerId, maxId) {
      if (!peerId) return;
      try {
        const res = await fetch(`/api/chat/${peerId}/read_until`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message_id: maxId }) });
        const data = await res.json();
        if (data.ok) {
          chatMessages.querySelectorAll(`.msg-bubble[data-is-read="0"]`).forEach(b => { if (parseInt(b.dataset.msgId, 10) <= maxId) b.dataset.isRead = "1"; });
          updateBadges(data.total_msgs, data.notifs);
          const chatItem = document.querySelector(`.chat-item[data-peer-id="${peerId}"]`);
          if (chatItem) { const badge = chatItem.querySelector('.chat-unread-badge'); if (badge) { if (data.chat_unread > 0) badge.textContent = data.chat_unread; else badge.remove(); } }
        }
      } catch (e) {}
    }

    function openChat(peerId, peerName, peerAvatar, peerNameplate, peerColor) {
      currentPeerId = peerId; activeUnreadId = null; lastReadId = 0; pendingFiles = []; lastRenderedMsgId = 0; replyToId = null; editingMsgId = null;
      if(replyPreviewBar) replyPreviewBar.style.display = 'none'; if(editPreviewBar) editPreviewBar.style.display = 'none'; if (chatForm && chatForm.querySelector('button')) chatForm.querySelector('button').innerHTML = chatIconSend;
      showScreen('chat');

      const avatarEl = document.getElementById('chatPeerAvatar');
      if (avatarEl) {
          avatarEl.innerHTML = peerAvatar ? `<img src="${escapeHtml(peerAvatar)}" class="avatar-img">` : escapeHtml(initialOf(peerName));
          avatarEl.style.setProperty('--h', hueOf(peerName));
      }

      // ПРИМЕНЯЕМ ПЛАШКУ КО ВСЕЙ ШАПКЕ
      const chatHeader = document.getElementById('chatHeader');
      if (chatHeader) {
          chatHeader.className = 'chat-header'; // Сброс старых классов
          if (peerNameplate) {
              chatHeader.classList.add('nameplate-area', peerNameplate);
          }
      }

      const peerInfo = document.getElementById('chatPeerLink');
      if (peerInfo) {
          peerInfo.className = 'chat-peer-info'; // Убираем nameplate-area отсюда
          peerInfo.href = `/artist/${peerId}`;
      }

      const nameEl = document.getElementById('chatPeerName');
      if (nameEl) {
          nameEl.textContent = peerName;
          nameEl.style.color = peerColor ? peerColor : 'inherit';
      }

      // Показываем бейдж pikme, если есть плашка
      const badgeEl = document.getElementById('chatPeerBadge');
      if (badgeEl) {
          badgeEl.style.display = peerNameplate ? 'inline-block' : 'none';
      }

      if (chatMessages) chatMessages.innerHTML = '<div style="text-align:center;padding:20px;">Загрузка...</div>';
      loadMessages(false);
      if (msgPollInterval) clearInterval(msgPollInterval); msgPollInterval = setInterval(() => loadMessages(true), 1500); if (chatInput) chatInput.focus();
    }

    function closeChat() {
      if (currentPeerId) { const allBubbles = chatMessages.querySelectorAll('.msg-bubble'); if (allBubbles.length > 0) { const maxId = parseInt(allBubbles[allBubbles.length - 1].dataset.msgId || '0', 10); if (maxId > 0) markReadUntil(currentPeerId, maxId); } }
      showScreen('placeholder'); currentPeerId = null; activeUnreadId = null; if (msgPollInterval) clearInterval(msgPollInterval); if (observer) observer.disconnect();
    }

    async function loadMessages(isPolling = false) {
      if (!currentPeerId || !chatMessages) return;
      try {
        const data = await api(`/api/chat/${currentPeerId}`); const latestMsg = data.messages && data.messages.length ? data.messages[data.messages.length - 1] : null;
        if (isPolling && latestMsg && latestMsg.id === lastRenderedMsgId && chatMessages.children.length > 0) return; if (latestMsg) lastRenderedMsgId = latestMsg.id;
        const wasAtBottom = chatMessages.scrollHeight - chatMessages.scrollTop <= chatMessages.clientHeight + 100; chatMessages.innerHTML = '';
        if (!data.messages || !data.messages.length) { chatMessages.innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted);">Напишите первое сообщение...</div>'; return; }
        let unreadDivider = null;
        data.messages.forEach(m => {
          if (data.unread_id === m.id && !activeUnreadId) activeUnreadId = m.id;
          if (activeUnreadId === m.id) { unreadDivider = document.createElement('div'); unreadDivider.className = 'chat-unread-divider'; unreadDivider.textContent = 'Непрочитанные сообщения'; chatMessages.appendChild(unreadDivider); }
          const isMine = parseInt(m.sender_id, 10) === parseInt(cfg.userId, 10);
          const bubble = document.createElement('div');

          // Проверяем, есть ли текст и медиа
          const hasText = m.text && m.text.trim().length > 0;
          const hasMedia = m.attachments && m.attachments.length > 0;

          // Если есть только медиа, без текста и без ответа — делаем пузырь прозрачным
          let extraClass = '';
          if (hasMedia && !hasText && !m.reply_to) {
              extraClass = ' media-only';
          }

          bubble.className = `msg-bubble ${isMine ? 'mine' : 'theirs'}${extraClass}`;
          bubble.dataset.msgId = m.id;
          // ... дальше остальной код
          bubble.className = `msg-bubble ${isMine ? 'mine' : 'theirs'}`; bubble.dataset.msgId = m.id; bubble.dataset.isRead = (!isMine && m.is_read === 0) ? "0" : "1"; bubble.dataset.text = m.text || '';
          let content = '';

          // 1. Блок ответа (если есть)
          if (m.reply_to) {
             content += `
               <div class="msg-reply-block" data-reply-id="${m.reply_to.id}">
                 <div class="msg-reply-author">${escapeHtml(m.reply_to.sender_name)}</div>
                 <div class="msg-reply-text">${m.reply_to.text ? escapeHtml(m.reply_to.text) : '<svg class="inline-svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg> Вложение'}</div>
               </div>
             `;
          }

          // 2. Медиа-сетка (картинки и видео)
          if (m.attachments && m.attachments.length > 0) {
            const imagesOnly = m.attachments.filter(a => a.media_type === 'image');
            const attCount = m.attachments.length;
            let gridClass = 'grid-1';
            if (attCount === 2) gridClass = 'grid-2';
            if (attCount === 3) gridClass = 'grid-3';
            if (attCount >= 4) gridClass = 'grid-multi';

            content += `<div class="msg-media-grid ${gridClass}">`;
            m.attachments.forEach((att) => {
              if (att.media_type === 'image') {
                const galleryData = encodeURIComponent(JSON.stringify(imagesOnly.map(i => i.url)));
                const imgIdx = imagesOnly.findIndex(i => i.url === att.url);
                content += `<img src="${att.url}" class="chat-media-img" data-gallery="${galleryData}" data-idx="${imgIdx}">`;
              } else {
                content += `<div class="video-wrapper"><video src="${att.url}" controlsList="nodownload noplaybackrate" disablepictureinpicture preload="metadata" controls></video><div class="video-expand-icon">⛶</div></div>`;
              }
            });
            content += `</div>`;
          }

          // 3. Текст сообщения (ПОД медиа)
          if (m.text) {
             content += `<div class="msg-text">${escapeHtml(m.text)}</div>`;
          }

          // 4. Время и галочки
          let check = '';
          if (isMine) {
            check = m.is_read === 1 ? '<span class="msg-check read">✓✓</span>' : '<span class="msg-check">✓</span>';
          }
          bubble.innerHTML = `${content}<span class="msg-time">${humanizeISO(m.created_at)} ${check}</span>`;

          chatMessages.appendChild(bubble);
        });
        if (!isPolling) { setTimeout(() => { if (unreadDivider) { const offset = unreadDivider.offsetTop - (chatMessages.clientHeight / 3); chatMessages.scrollTop = Math.max(0, offset); } else { chatMessages.scrollTop = chatMessages.scrollHeight; } checkScrollBtn(); }, 50); }
        else if (wasAtBottom) { chatMessages.scrollTop = chatMessages.scrollHeight; }
        if (!observer) setupObserver(); chatMessages.querySelectorAll('.msg-bubble[data-is-read="0"]').forEach(b => observer.observe(b));
      } catch (err) { chatMessages.innerHTML = '<div style="text-align:center;padding:20px;color:var(--rose);">Ошибка загрузки</div>'; }
    }

    function checkScrollBtn() {
      if (!chatMessages || !scrollBtn) return; const isScrolledUp = chatMessages.scrollHeight - chatMessages.scrollTop > chatMessages.clientHeight + 100;
      if (isScrolledUp) {
        let unreadCount = 0; const threshold = chatMessages.scrollTop + chatMessages.clientHeight;
        chatMessages.querySelectorAll('.msg-bubble[data-is-read="0"]').forEach(b => { if (b.offsetTop > threshold) unreadCount++; });
        if (unreadCount > 0) { if (scrollUnreadCount) { scrollUnreadCount.textContent = unreadCount; scrollUnreadCount.style.display = 'block'; } } else { if (scrollUnreadCount) scrollUnreadCount.style.display = 'none'; }
        scrollBtn.style.display = 'flex';
      } else { scrollBtn.style.display = 'none'; }
    }

    if (chatMessages) chatMessages.addEventListener('scroll', checkScrollBtn);
    if (scrollBtn) scrollBtn.addEventListener('click', () => { chatMessages.scrollTo({ top: chatMessages.scrollHeight, behavior: 'smooth' }); });

    function showContextMenu(x, y, bubble) {
      contextMsgId = parseInt(bubble.dataset.msgId, 10); const isMine = bubble.classList.contains('mine');
      document.getElementById('ctxEditBtn').style.display = isMine ? 'block' : 'none'; document.getElementById('ctxDeleteBtn').style.display = isMine ? 'block' : 'none';
      msgContextMenu.style.display = 'flex'; const menuW = 150, menuH = 150; msgContextMenu.style.left = Math.min(x, window.innerWidth - menuW) + 'px'; msgContextMenu.style.top = Math.min(y, window.innerHeight - menuH) + 'px';
    }
    function closeContextMenu() { msgContextMenu.style.display = 'none'; }

    document.addEventListener('contextmenu', e => { const bubble = e.target.closest('.msg-bubble'); if (bubble && msgContextMenu) { e.preventDefault(); showContextMenu(e.clientX, e.clientY, bubble); } });

    let touchTimerMsg;
    document.addEventListener('touchstart', e => { const bubble = e.target.closest('.msg-bubble'); if (bubble && msgContextMenu) { touchTimerMsg = setTimeout(() => { showContextMenu(e.touches[0].clientX, e.touches[0].clientY, bubble); }, 500); } }, { passive: true });
    document.addEventListener('touchend', () => clearTimeout(touchTimerMsg)); document.addEventListener('touchmove', () => clearTimeout(touchTimerMsg));

    document.addEventListener('click', e => {
      if (!e.target.closest('#msgContextMenu') && e.type !== 'contextmenu') closeContextMenu();
      const replyBlock = e.target.closest('.msg-reply-block'); if (replyBlock) { e.preventDefault(); const targetId = replyBlock.dataset.replyId; const targetBubble = chatMessages.querySelector(`.msg-bubble[data-msg-id="${targetId}"]`); if (targetBubble) { targetBubble.scrollIntoView({ behavior: 'smooth', block: 'center' }); targetBubble.classList.add('highlight-msg'); setTimeout(() => targetBubble.classList.remove('highlight-msg'), 2000); } else { toast('Исходное сообщение не найдено', 'error'); } }
    });

    document.getElementById('ctxReplyBtn')?.addEventListener('click', () => {
      const bubble = chatMessages.querySelector(`.msg-bubble[data-msg-id="${contextMsgId}"]`);
      if (bubble) {
        replyToId = contextMsgId; const author = bubble.classList.contains('mine') ? 'Вы' : (document.getElementById('chatPeerName').textContent || 'Собеседник'); const text = bubble.dataset.text || (bubble.querySelector('.msg-media-grid') ? '📷 Вложение' : '');
        if (replyPreviewAuthor) replyPreviewAuthor.textContent = author; if (replyPreviewText) replyPreviewText.textContent = text; if (replyPreviewBar) replyPreviewBar.style.display = 'flex'; chatInput.focus();
      }
      closeContextMenu();
    });

    document.getElementById('cancelReplyBtn')?.addEventListener('click', () => { replyToId = null; if (replyPreviewBar) replyPreviewBar.style.display = 'none'; });

    document.getElementById('ctxDeleteBtn')?.addEventListener('click', async () => {
      if (!confirm('Удалить это сообщение?')) return;
      try { await api(`/api/chat/message/${contextMsgId}/delete`, { method: 'POST' }); const bubble = chatMessages.querySelector(`.msg-bubble[data-msg-id="${contextMsgId}"]`); if (bubble) bubble.remove(); toast('Сообщение удалено'); } catch (err) { toast('Ошибка удаления', 'error'); } closeContextMenu();
    });

    document.getElementById('ctxEditBtn')?.addEventListener('click', () => {
      const bubble = chatMessages.querySelector(`.msg-bubble[data-msg-id="${contextMsgId}"]`); if (!bubble) return;
      editingMsgId = contextMsgId; editingOldText = bubble.dataset.text; chatInput.value = editingOldText;
      if (editPreviewBar && editPreviewText) { editPreviewText.textContent = editingOldText; editPreviewBar.style.display = 'flex'; }
      const btn = chatForm.querySelector('button'); if (btn) btn.innerHTML = chatIconCheck; chatInput.focus(); closeContextMenu();
    });

    document.getElementById('cancelEditBtn')?.addEventListener('click', () => {
      editingMsgId = null; editingOldText = ''; chatInput.value = '';
      if (editPreviewBar) editPreviewBar.style.display = 'none'; const btn = chatForm.querySelector('button'); if (btn) btn.innerHTML = chatIconSend;
    });

    document.querySelectorAll('.chat-item').forEach(item => { item.addEventListener('click', e => { e.preventDefault(); openChat(item.dataset.peerId, item.dataset.peerName, item.dataset.peerAvatar, item.dataset.peerNameplate, item.dataset.peerColor); }); });

    chatFile?.addEventListener('change', async () => {
      const files = chatFile.files; if (!files.length) { if(chatFilePreview) chatFilePreview.style.display = 'none'; return; }
      if(chatFilePreview) { chatFilePreview.innerHTML = '<div style="font-size:12px;color:var(--muted);">Загрузка...</div>'; chatFilePreview.style.display = 'flex'; pendingFiles = [];
        for (let i = 0; i < files.length; i++) { const fd = new FormData(); fd.append('file', files[i]); try { const res = await fetch('/api/upload_media', { method: 'POST', body: fd }); const data = await res.json(); if (data.ok) pendingFiles.push({ url: data.url, type: data.type }); else toast('Ошибка формата', 'error'); } catch (err) { toast('Ошибка загрузки', 'error'); } }
        chatFilePreview.innerHTML = ''; pendingFiles.forEach(f => { const el = f.type === 'video' ? document.createElement('video') : document.createElement('img'); el.src = f.url; if (el.tagName === 'VIDEO') el.controls = true; chatFilePreview.appendChild(el); });
      }
    });

    if (chatForm) {
      chatForm.addEventListener('submit', async e => {
        e.preventDefault(); const text = chatInput.value.trim();
        if (editingMsgId) { if (!text || text === editingOldText) { document.getElementById('cancelEditBtn')?.click(); return; } const btn = chatForm.querySelector('button'); if (btn) btn.disabled = true; try { await api(`/api/chat/message/${editingMsgId}/edit`, { method: 'POST', body: JSON.stringify({ text }) }); toast('Сохранено'); editingMsgId = null; chatInput.value = ''; if (editPreviewBar) editPreviewBar.style.display = 'none'; if (btn) btn.innerHTML = chatIconSend; loadMessages(false); } catch (err) { toast('Ошибка', 'error'); } finally { if (btn) btn.disabled = false; } return; }
        if ((!text && pendingFiles.length === 0) || !currentPeerId) return;
        const btn = chatForm.querySelector('button'); if (btn) btn.disabled = true;
        try { await api(`/api/chat/${currentPeerId}`, { method: 'POST', body: JSON.stringify({ text, files: pendingFiles, reply_to_id: replyToId }) }); chatInput.value = ''; pendingFiles = []; replyToId = null; if(replyPreviewBar) replyPreviewBar.style.display = 'none'; if(chatFilePreview) { chatFilePreview.style.display = 'none'; chatFilePreview.innerHTML = ''; } chatFile.value = ''; } catch (err) { toast('Ошибка отправки', 'error'); }
        if (btn) btn.disabled = false; chatMessages.scrollTop = chatMessages.scrollHeight; loadMessages(true);
      });
    }

    document.getElementById('chatBackBtn')?.addEventListener('click', closeChat);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (messengerLayout.classList.contains('chat-open')) closeChat(); else if (messengerLayout.classList.contains('notif-open')) showScreen('placeholder'); } });

    const openNotifsBtn = document.getElementById('openNotifsBtn'), notifBackBtn = document.getElementById('notifBackBtn'), notifList = document.getElementById('notifList');
    if (openNotifsBtn) {
      openNotifsBtn.addEventListener('click', async () => {
        showScreen('notifications'); if (notifList) notifList.innerHTML = '<div style="text-align:center;padding:40px;">Загрузка...</div>';
        try {
          const res = await fetch('/api/notifications'); const data = await res.json();
          if (notifList) {
            notifList.innerHTML = '';
            if (!data.notifications || !data.notifications.length) notifList.innerHTML = '<div style="text-align:center;padding:40px;color:var(--muted);">Нет уведомлений</div>';
            else {
              data.notifications.forEach(n => {
                const card = document.createElement('div'); card.className = `notif-item ${n.is_read === 0 ? 'notif-unread' : ''}`;
                let text = n.type === 'like' ? 'оценил(а) вашу работу' :
                           n.type === 'comment' ? 'прокомментировал(а) работу' :
                           n.type === 'reply' ? 'ответил(а) на ваш комментарий' : 'подписался(-ась) на вас';
                let commentHtml = ((n.type === 'comment' || n.type === 'reply') && n.comment_text) ? `<div class="notif-quote">«${escapeHtml(n.comment_text)}»</div>` : '';
                const avatar = n.actor_avatar ? `<img src="${n.actor_avatar}" alt="${escapeHtml(n.actor_name)}">` : escapeHtml(initialOf(n.actor_name));
                const artwork = n.artwork_id ? `<button class="notif-thumb-btn" data-id="${n.artwork_id}" data-comment="${n.comment_id || ''}"><img src="${n.artwork_image || '/static/img/logo.png'}" class="notif-thumb"></button>` : '';

                card.innerHTML = `
                  <a href="/artist/${n.actor_id}" class="notif-avatar" style="--h:${hueOf(n.actor_name)}">${avatar}</a>
                  <div class="notif-content">
                    <div class="notif-text"><a href="/artist/${n.actor_id}" class="notif-name"><b>${escapeHtml(n.actor_name)}</b></a> ${text}</div>
                    ${commentHtml}
                    <div class="notif-time">${humanizeISO(n.created_at)}</div>
                  </div>
                  ${artwork}`;
                notifList.appendChild(card);
              });
            }
          }
          window.checkUnread();
        } catch (e) { if (notifList) notifList.innerHTML = 'Ошибка'; }
      });
    }
    if (notifBackBtn) notifBackBtn.addEventListener('click', () => showScreen('placeholder'));
  }

  /* ================= Форма Обратной связи ================= */
  const contactForm = document.getElementById('contactForm');
  if (contactForm) {
    contactForm.addEventListener('submit', async e => {
      e.preventDefault(); const btn = contactForm.querySelector('button[type="submit"]'); const originalText = btn.textContent; btn.disabled = true; btn.textContent = 'Отправка...';
      const formData = new FormData(contactForm); const payload = Object.fromEntries(formData.entries());
      try { const res = await api('/contact', { method: 'POST', body: JSON.stringify(payload) }); if (res.ok) { toast('Сообщение отправлено!'); contactForm.reset(); } else { toast('Не удалось отправить', 'error'); } } catch (err) { toast('Ошибка сети', 'error'); } finally { btn.disabled = false; btn.textContent = originalText; }
    });
  }
  /* ================= Логика показа глазика пароля ================= */
  document.querySelectorAll('.password-wrapper input').forEach(input => {
    const btn = input.parentElement.querySelector('.toggle-pwd');
    if (!btn) return;

    input.addEventListener('input', () => {
      if (input.value.length > 0) {
        btn.classList.add('show');
      } else {
        btn.classList.remove('show');
        // Если поле очистили, принудительно возвращаем скрытый текст
        input.type = 'password';
        btn.style.color = 'var(--muted)';
      }
    });
  });
    /* ================= Автоскрытие элементов управления ================= */
  // Для Лайтбокса (работы)
  if (lightbox) {
    const lbPrev = lightbox.querySelector('[data-lb-prev]');
    const lbNext = lightbox.querySelector('[data-lb-next]');
    const lbThumbs = document.getElementById('lbThumbs');
    const elements = [lbPrev, lbNext, lbThumbs].filter(Boolean);

    let hideTimer;
    const hideUI = () => {
      elements.forEach(el => {
        if (!el.hidden) el.classList.add('ui-hidden');
      });
    };
    const showUI = () => {
      if (lightbox.hidden) return;
      elements.forEach(el => el.classList.remove('ui-hidden'));
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideUI, 2000);
    };

    lightbox.addEventListener('mousemove', showUI);
    lightbox.addEventListener('touchstart', showUI);
    lightbox.addEventListener('touchmove', showUI);
    lightbox.addEventListener('click', showUI);

    const observer = new MutationObserver(() => {
      if (!lightbox.hidden) showUI();
      else clearTimeout(hideTimer);
    });
    observer.observe(lightbox, { attributes: true, attributeFilter: ['hidden'] });
  }

  // Для Медиа-галереи (чаты)
  if (mediaModal) {
    const mediaModalPrev = document.getElementById('mediaModalPrev');
    const mediaModalNext = document.getElementById('mediaModalNext');
    const mediaModalThumbs = document.getElementById('mediaModalThumbs');
    const elements = [mediaModalPrev, mediaModalNext, mediaModalThumbs].filter(Boolean);

    let hideTimer;
    const hideUI = () => {
      elements.forEach(el => {
        if (!el.hidden) el.classList.add('ui-hidden');
      });
    };
    const showUI = () => {
      if (mediaModal.hidden) return;
      elements.forEach(el => el.classList.remove('ui-hidden'));
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hideUI, 2000);
    };

    mediaModal.addEventListener('mousemove', showUI);
    mediaModal.addEventListener('touchstart', showUI);
    mediaModal.addEventListener('touchmove', showUI);
    mediaModal.addEventListener('click', showUI);

    const observer = new MutationObserver(() => {
      if (!mediaModal.hidden) showUI();
      else clearTimeout(hideTimer);
    });
    observer.observe(mediaModal, { attributes: true, attributeFilter: ['hidden'] });
  }
})();