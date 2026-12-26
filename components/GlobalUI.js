import React from 'react';
import { useNotification } from '../context/NotificationContext';
import TermsAcceptanceModal from './TermsAcceptanceModal';
import { 
  FaCheckCircle, FaExclamationCircle, FaTimes, 
  FaExclamationTriangle, FaInfoCircle 
} from 'react-icons/fa';

// Split a confirm message into bullet items ("• ...") and plain text lines.
function parseModalMessage(message) {
  const items = [];
  const text = [];
  String(message || '').split(/\r?\n/).forEach(raw => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith('•')) {
      const body = line.replace(/^•\s*/, '');
      const m = body.match(/^'([^']+)'\s*-\s*(.+)$/);
      items.push(m ? { name: m[1], detail: m[2] } : { name: '', detail: body });
    } else {
      text.push(line);
    }
  });
  return { items, text };
}

export default function GlobalUI() {
  const { notifications, modal, closeModal } = useNotification();

  return (
    <>
      <TermsAcceptanceModal />
      <div className="global-toast-container">
        {notifications.map(n => (
          <div key={n.id} className={`custom-toast ${n.type}`}>
            <div className="toast-icon">
              {n.type === 'success' ? <FaCheckCircle /> : 
               n.type === 'error' ? <FaExclamationCircle /> : 
               n.type === 'warning' ? <FaExclamationTriangle /> : <FaInfoCircle />}
            </div>
            <div className="toast-content">{n.message}</div>
          </div>
        ))}
      </div>

      {modal && (() => {
        const { items, text } = parseModalMessage(modal.message);
        const hasList = items.length > 0;
        const cleanTitle = String(modal.title || '').replace(/^[^A-Za-z0-9]+/, '');
        return (
        <div className="modal-overlay" onClick={() => modal.onCancel()}>
          <div className={`modal-box${hasList ? ' has-list' : ''} tone-${modal.type || 'warning'}`} onClick={e => e.stopPropagation()}>
            <div className="modal-body">
              <div className="modal-icon-small">
                {modal.type === 'error' ? <FaExclamationCircle className="error" /> : 
                 modal.type === 'info' ? <FaInfoCircle className="info" /> : 
                 modal.type === 'success' ? <FaCheckCircle className="success" /> :
                 <FaExclamationTriangle className="warning" />}
              </div>
              <h3>{hasList ? cleanTitle : modal.title}</h3>
              {hasList ? (
                <>
                  <div className="modal-count">{items.length} {items.length === 1 ? 'issue' : 'issues'} found</div>
                  <ul className="modal-list">
                    {items.map((it, i) => (
                      <li key={i} className="modal-list-item">
                        <span className="modal-list-dot" />
                        <span className="modal-list-text">
                          {it.name && <strong>{it.name}</strong>}
                          <em>{it.detail}</em>
                        </span>
                      </li>
                    ))}
                  </ul>
                  {text.length > 0 && <p className="modal-ask">{text.join(' ')}</p>}
                </>
              ) : (
                <p>{modal.message}</p>
              )}
            </div>
            <div className="modal-footer">
              {modal.showCancel !== false && (
                <button className="btn-cancel" onClick={() => modal.onCancel()}>{modal.cancelText || 'Cancel'}</button>
              )}
              <button className={`btn-confirm ${modal.type || 'warning'}`} onClick={() => modal.onConfirm()}>
                {modal.confirmText || 'Proceed'}
              </button>
            </div>
            <button className="modal-close-x" onClick={() => modal.onCancel()}><FaTimes /></button>
          </div>
        </div>
        );
      })()}

      <style jsx global>{`
        .global-toast-container {
          position: fixed;
          top: 32px;
          right: 32px;
          z-index: 99999;
          display: flex;
          flex-direction: column;
          gap: 12px;
          pointer-events: none;
        }

        .custom-toast {
          padding: 14px 20px;
          background: #0f172a;
          color: white;
          border-radius: 12px;
          display: flex;
          align-items: center;
          gap: 12px;
          box-shadow: 0 10px 30px rgba(0,0,0,0.1);
          animation: slideInRight 0.3s cubic-bezier(0.4, 0, 0.2, 1);
          pointer-events: auto;
          min-width: 280px;
          max-width: 400px;
          overflow-wrap: anywhere;
        }

        @keyframes slideInRight {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }

        .custom-toast.success { border-left: 3px solid #10b981; }
        .custom-toast.error { border-left: 3px solid #ef4444; }
        .custom-toast.warning { border-left: 3px solid #f97316; }

        .toast-icon { font-size: 18px; }
        .success .toast-icon { color: #10b981; }
        .error .toast-icon { color: #ef4444; }
        .warning .toast-icon { color: #f97316; }

        .toast-content { font-size: 13px; font-weight: 600; }

        /* Modal Styles */
        .modal-overlay {
          position: fixed;
          top: 0; right: 0; bottom: 0; left: 0;
          background: rgba(15, 23, 42, 0.05);
          backdrop-filter: blur(6px);
          /* Must sit above page-level dialogs (Edit Order / Payment wrappers use 10005-10010) */
          z-index: 20000;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
          animation: fadeIn 0.2s ease;
        }

        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        .modal-box {
          background: white;
          width: 100%;
          max-width: 360px;
          max-height: calc(100vh - 48px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
          max-height: calc(100dvh - 48px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
          border-radius: 20px;
          position: relative;
          overflow: hidden;
          box-shadow: 0 20px 50px rgba(15, 23, 42, 0.08);
          border: 1px solid #e2e8f0;
          border-top: 3px solid #f97316;
          animation: popUp 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
        }

        @keyframes popUp {
          from { transform: scale(0.95); opacity: 0; }
          to { transform: scale(1); opacity: 1; }
        }

        .modal-body {
          padding: 32px 24px 24px;
          text-align: center;
        }

        .modal-icon-small { font-size: 32px; margin-bottom: 16px; opacity: 0.8; }
        .modal-box.has-list { max-width: 420px; display: flex; flex-direction: column; }
        .modal-box.has-list .modal-body { padding: 26px 22px 18px; overflow-y: auto; min-height: 0; }
        .modal-box.has-list .modal-icon-small {
          width: 52px; height: 52px; margin: 0 auto 12px; border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          font-size: 22px; opacity: 1; background: #fff7ed;
          box-shadow: 0 0 0 6px #fffaf5;
        }
        .modal-box.has-list.tone-error .modal-icon-small { background: #fef2f2; box-shadow: 0 0 0 6px #fffafa; }
        .modal-count {
          display: inline-block; margin: 2px 0 12px; padding: 3px 11px; border-radius: 999px;
          font-size: 11px; font-weight: 700; letter-spacing: 0.02em; color: #c2410c; background: #fff7ed;
        }
        .modal-list { list-style: none; margin: 0 0 14px; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow-y: auto; text-align: left; scrollbar-width: thin; }
        .modal-list-item {
          display: flex; align-items: flex-start; gap: 10px; padding: 9px 12px;
          border-radius: 12px; background: #fffaf5; border: 1px solid #ffedd5;
        }
        .modal-list-dot { flex-shrink: 0; width: 7px; height: 7px; margin-top: 6px; border-radius: 50%; background: #f97316; }
        .modal-list-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; overflow-wrap: anywhere; }
        .modal-list-text strong { font-size: 13px; font-weight: 700; color: #1e293b; }
        .modal-list-text em { font-style: normal; font-size: 12px; font-weight: 500; line-height: 1.4; color: #64748b; }
        .modal-body p.modal-ask { font-size: 13px; font-weight: 600; color: #475569; }
        .modal-icon-small .warning { color: #f97316; }
        .modal-icon-small .error { color: #ef4444; }
        .modal-icon-small .info { color: #f97316; }
        .modal-icon-small .success { color: #10b981; }

        .modal-body h3 { 
          margin: 0 0 8px; 
          font-size: 16px; 
          font-weight: 800; 
          color: #0f172a; 
          letter-spacing: -0.3px;
          overflow-wrap: anywhere;
        }

        .modal-body p { 
          margin: 0; 
          font-size: 13px; 
          color: #94a3b8; 
          line-height: 1.5; 
          font-weight: 500;
        }

        .modal-footer {
          padding: 0 24px 24px;
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
        }

        .btn-cancel {
          padding: 10px;
          border-radius: 12px;
          border: 1px solid #f1f5f9;
          background: #fff;
          color: #94a3b8;
          font-weight: 700;
          font-size: 12px;
          cursor: pointer;
          transition: 0.2s;
        }
        .btn-cancel:hover { background: #f8fafc; color: #64748b; border-color: #e2e8f0; }

        .btn-confirm {
          padding: 10px;
          border-radius: 12px;
          color: white;
          font-weight: 700;
          font-size: 12px;
          cursor: pointer;
          transition: 0.2s;
        }
        .btn-confirm.warning { background: #f97316; border: 1px solid #ea580c; }
        .btn-confirm.warning:hover { background: #ea580c; transform: translateY(-1px); }
        
        .btn-confirm.error { background: #ef4444; border: 1px solid #dc2626; }
        .btn-confirm.error:hover { background: #dc2626; transform: translateY(-1px); }
        
        .btn-confirm.success { background: #10b981; border: 1px solid #059669; }
        .btn-confirm.success:hover { background: #059669; transform: translateY(-1px); }

        .modal-close-x {
          position: absolute;
          top: 12px;
          right: 12px;
          width: 24px;
          height: 24px;
          border: none;
          background: #f8fafc;
          color: #cbd5e1;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: 0.2s;
          font-size: 10px;
        }
        .modal-close-x:hover { background: #f1f5f9; color: #ef4444; }

        @media (max-width: 640px) {
          .global-toast-container {
            top: auto;
            right: 12px;
            left: 12px;
            bottom: calc(16px + env(safe-area-inset-bottom, 0px));
          }

          .custom-toast {
            width: 100%;
            min-width: 0;
            max-width: none;
          }

          .modal-overlay {
            align-items: flex-end;
            padding: 0;
          }

          .modal-box {
            max-width: none;
            max-height: calc(100vh - env(safe-area-inset-top, 0px));
            max-height: calc(100dvh - env(safe-area-inset-top, 0px));
            border-radius: 22px 22px 0 0;
          }

          .modal-body {
            padding: 28px 20px 20px;
          }

          .modal-footer {
            grid-template-columns: 1fr;
            padding: 0 20px calc(20px + env(safe-area-inset-bottom, 0px));
          }
        }
      `}</style>
    </>
  );
}
