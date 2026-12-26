import React from 'react';
import { Brand } from './Icon';

export default function AuthLayout({ title, children }) {
  return (
    <main className="auth" id="main">
      <Brand />
      <section aria-labelledby="auth-title">
        <h1 id="auth-title">{title}</h1>
        {children}
      </section>
    </main>
  );
}
