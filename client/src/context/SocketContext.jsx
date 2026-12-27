import React, { createContext, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { getBackendUrl } from '../services/api';

const SocketContext = createContext();

export function useSocket() {
  return useContext(SocketContext);
}

export function SocketProvider({ children }) {
  const { token } = useAuth();
  const [socket, setSocket] = useState(null);
  const [isConnected, setConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState(() => new Set());

  useEffect(() => {
    if (!token) return undefined;
    const connection = io(getBackendUrl(), {
      auth: { token }, autoConnect: false, timeout: 8000,
      transports: ['websocket', 'polling'], tryAllTransports: true
    });
    const reconnect = () => {
      if (!document.hidden && !connection.connected) connection.connect();
    };
    window.addEventListener('online', reconnect);
    document.addEventListener('visibilitychange', reconnect);
    connection.on('connect', () => setConnected(true));
    connection.on('disconnect', () => {
      setConnected(false);
      setOnlineUsers(new Set());
    });
    connection.on('presence-list', ids => setOnlineUsers(new Set(ids)));
    connection.on('presence-change', ({ id, online }) => {
      setOnlineUsers(previous => {
        const next = new Set(previous);
        if (online) next.add(id);
        else next.delete(id);
        return next;
      });
    });
    setSocket(connection);
    connection.connect();
    return () => {
      window.removeEventListener('online', reconnect);
      document.removeEventListener('visibilitychange', reconnect);
      connection.removeAllListeners();
      connection.disconnect();
      setSocket(null);
      setConnected(false);
      setOnlineUsers(new Set());
    };
  }, [token]);

  return (
    <SocketContext.Provider value={{
      socket, onlineUsers, isConnected,
      refreshPresence: () => { if (socket?.connected) socket.emit('presence-refresh'); }
    }}>
      {children}
    </SocketContext.Provider>
  );
}
