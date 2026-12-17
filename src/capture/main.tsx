import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { followWindowTheme } from '../components/settings/windowTheme';
import { CaptureApp } from './CaptureApp';
import '../styles.css';
import './capture.css';

void followWindowTheme().catch(() => { /* Window keeps default Epizen palette. */ });

const root = document.getElementById('root');
if (!root) throw new Error('capture.html has no #root element');
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary label="Quick Entry">
      <CaptureApp />
    </ErrorBoundary>
  </StrictMode>,
);
