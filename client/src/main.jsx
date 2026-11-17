import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './monacoSetup.js';
import App from './App.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
