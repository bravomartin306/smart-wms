import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api, getToken, setToken } from '../api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [warehouses, setWarehouses] = useState([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const [alertCount, setAlertCount] = useState(0);

  const refreshGlobalMeta = useCallback(async () => {
    try {
      const [whs, alertsData] = await Promise.all([
        api.get('/api/warehouses').catch(() => []),
        api.get('/api/alerts').catch(() => ({ alerts: [] })),
      ]);
      setWarehouses(whs);
      setAlertCount((alertsData.alerts || []).filter((a) => !a.is_acknowledged).length);
    } catch {
      // ignore meta refresh errors
    }
  }, []);

  useEffect(() => {
    const onUnauth = () => {
      setUser(null);
      setToken(null);
    };
    window.addEventListener('smartwms:unauthorized', onUnauth);
    return () => window.removeEventListener('smartwms:unauthorized', onUnauth);
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api.get('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        return refreshGlobalMeta();
      })
      .catch(() => {
        setToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [refreshGlobalMeta]);

  const login = async (email, password) => {
    const res = await api.post('/api/auth/login', { email, password });
    setToken(res.token);
    setUser(res.user);
    await refreshGlobalMeta();
    return res.user;
  };

  const logout = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // ignore
    }
    setToken(null);
    setUser(null);
    setSelectedWarehouseId('');
  };

  const hasPerm = useCallback(
    (...perms) => {
      if (!user) return false;
      const p = user.permissions || [];
      if (p.includes('*')) return true;
      return perms.some((req) => p.includes(req));
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        logout,
        hasPerm,
        warehouses,
        selectedWarehouseId,
        setSelectedWarehouseId,
        alertCount,
        refreshGlobalMeta,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
