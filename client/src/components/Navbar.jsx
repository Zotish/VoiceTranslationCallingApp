import React from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Avatar, Brand, Icon } from './Icon';

const links = [
  ['/dashboard', 'Calls', 'history'],
  ['/contacts', 'Contacts', 'contacts'],
  ['/settings', 'Settings', 'settings']
];

export default function Navbar() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  if (pathname === '/call') return null;
  return (
    <header className="app-header">
      <div className="header-inner">
        <Link to="/dashboard" className="brand-link"><Brand /></Link>
        <nav className="main-nav" aria-label="Main navigation">
          {links.map(([to, label, icon]) => (
            <NavLink to={to} key={to} className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}>
              <Icon name={icon} size={17} /> {label}
            </NavLink>
          ))}
        </nav>
        <Link className="header-profile" to="/settings" aria-label="Your profile">
          <Avatar name={user.name} /> <span>{user.name}</span>
        </Link>
      </div>
    </header>
  );
}
