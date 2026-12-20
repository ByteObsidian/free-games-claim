import React from 'react';
import ReactDOM from 'react-dom/client';
import { PopupApp } from '@/src/ui/PopupApp.tsx';
import './theme.css';

if (/android/i.test(navigator.userAgent)) {
  document.documentElement.classList.add('android');
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <PopupApp />
  </React.StrictMode>,
);
