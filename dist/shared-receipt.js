(() => {
  const bridge = window.Capacitor?.Plugins?.SharedReceipt;
  if (!bridge || window.Capacitor.getPlatform() !== 'android') return;

  let current;
  let processing = false;
  let refreshQueued = false;

  function elements() {
    const dialog = document.createElement('dialog');
    dialog.className = 'space-dialog space-sheet';
    dialog.setAttribute('aria-labelledby', 'shared-receipt-title');
    dialog.innerHTML = `<div class="space-dialog-head"><h2 id="shared-receipt-title">Which Space is this receipt for?</h2></div>
      <p>Choose where to attach the photo in Tara’s chat.</p>
      <div class="space-options"></div>
      <p role="status"></p>
      <button type="button" class="setup-back">Cancel</button>`;
    document.body.append(dialog);
    return dialog;
  }

  async function showPending() {
    if (!current) return;
    if (processing) {
      refreshQueued = true;
      return;
    }
    processing = true;
    const source = current;
    let dialog;
    try {
      const pending = await bridge.getPending();
      if (!pending.id || current !== source) return;
      const choices = pending.error ? [] : await source.writableSpaces();
      if (current !== source) return;

      dialog = elements();
      const status = dialog.querySelector('[role=status]');
      const cancel = dialog.querySelector('.setup-back');
      const list = dialog.querySelector('.space-options');
      if (pending.error || !choices.length) {
        dialog.querySelector('h2').textContent = 'Receipt couldn’t be attached';
        dialog.querySelector('p').textContent = pending.error || 'You need a Space where you can add expenses.';
        cancel.textContent = 'Close';
      }
      const back = event => {
        if (!dialog.open) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel.click();
      };
      window.addEventListener('paisa-back', back, true);
      await new Promise(resolve => {
        const finish = () => {
          window.removeEventListener('paisa-back', back, true);
          dialog.close();
          dialog.remove();
          resolve();
        };
        let submitting = false;
        cancel.onclick = async () => {
          if (submitting) return;
          submitting = true;
          try { await bridge.clear({id: pending.id}); }
          finally { finish(); }
        };
        dialog.addEventListener('cancel', event => {
          event.preventDefault();
          cancel.click();
        });
        for (const space of choices) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'space-option';
          const label = document.createElement('span');
          label.className = 'space-option-copy';
          const name = document.createElement('b');
          name.textContent = space.name;
          label.append(name);
          if (space.id === source.spaceId) {
            const detail = document.createElement('small');
            detail.textContent = 'Current Space';
            label.append(detail);
          }
          button.append(label);
          button.onclick = async () => {
            if (submitting) return;
            submitting = true;
            for (const control of dialog.querySelectorAll('button')) control.disabled = true;
            status.textContent = 'Opening Tara…';
            try {
              if (current?.userId !== source.userId) throw Error('Sign in again to continue.');
              const {data, mimeType} = await bridge.read({id: pending.id});
              const decoded = atob(data);
              const bytes = new Uint8Array(decoded.length);
              for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
              const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1];
              const file = new File([bytes], `Shared receipt.${extension}`, {type: mimeType});
              if (current?.userId !== source.userId) throw Error('Sign in again to continue.');
              if (current.spaceId !== space.id) await source.switchSpace(space.id);
              if (current?.userId !== source.userId || current.spaceId !== space.id) throw Error('The selected Space couldn’t be opened.');
              current.openChat();
              await current.attach(file);
              try { await bridge.clear({id: pending.id}); }
              finally { finish(); }
            } catch (error) {
              if (!dialog.open) return;
              status.textContent = error.message || 'Couldn’t attach that photo. Try again.';
              for (const control of dialog.querySelectorAll('button')) control.disabled = false;
              submitting = false;
            }
          };
          list.append(button);
        }
        dialog.showModal();
      });
    } catch {
      dialog?.remove();
    } finally {
      processing = false;
      if (refreshQueued) {
        refreshQueued = false;
        void showPending();
      }
    }
  }

  window.PaisaReceiptShare = {
    mount(context) {
      current = context;
      void showPending();
      return () => { if (current === context) current = undefined; };
    }
  };
  Promise.resolve(bridge.addListener('receiptReady', showPending)).catch(() => {});
})();
