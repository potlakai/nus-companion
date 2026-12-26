// must(): this quit cannot wait for an answer (an exam is starting). One try at saving, no question.
function createQuitGuard({ flush, ask, retryQuit, must = () => false, log = () => {} }) {
  let allowUnsavedQuit = false;
  let promptOpen = false;
  let triedForExam = false;

  return function guardQuit(event) {
    if (allowUnsavedQuit) return true;
    if (must()) {
      if (triedForExam) return true;
      triedForExam = true;
      let saved;
      try { saved = flush(); } catch (error) { saved = { ok: false, message: error?.message }; }
      if (!saved?.ok) log('closing for an exam, and the last changes could not be saved: ' + (saved?.message || 'unknown'));
      return true;
    }
    if (promptOpen) {
      event?.preventDefault?.();
      return false;
    }

    let outcome;
    try {
      outcome = flush();
    } catch (error) {
      outcome = {
        ok: false,
        kind: 'integrity',
        message: error?.message || 'Just Click could not save your latest changes.',
      };
    }

    if (outcome?.ok) return true;

    event?.preventDefault?.();
    promptOpen = true;
    Promise.resolve(ask(outcome))
      .then((decision) => {
        promptOpen = false;
        if (decision === 'quit_without_saving') {
          allowUnsavedQuit = true;
          retryQuit();
        }
      })
      .catch(() => { promptOpen = false; });
    return false;
  };
}

module.exports = { createQuitGuard };
