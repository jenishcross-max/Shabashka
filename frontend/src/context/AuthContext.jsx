import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api';

const AuthContext = createContext(null);

// Паузы между повторами /auth/me, мс: всего около минуты — столько Render
// просыпается после простоя.
const AUTH_RETRIES = [3000, 6000, 12000, 24000];

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('shabashka_token'));
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setLoading(false);
      return undefined;
    }
    let alive = true;
    let timer = null;

    // Сервер на бесплатном Render после простоя просыпается до минуты, а
    // мобильная сеть рвётся. Пока не ясно, действителен ли вход, держим
    // «загрузку» и пробуем ещё: иначе личные страницы отправляли бы на /login.
    const attempt = (n) => {
      api
        .me(token)
        .then(({ user }) => {
          if (!alive) return;
          setUser(user);
          setLoading(false);
        })
        .catch((err) => {
          if (!alive) return;
          // Выходим, только если сервер сам сказал, что вход недействителен
          // (401) или аккаунт заблокирован (403). Раньше выкидывало при любой
          // ошибке — и человек терял вход из-за обрыва связи.
          if (err.status === 401 || err.status === 403) {
            setToken(null);
            setUser(null);
            localStorage.removeItem('shabashka_token');
            setLoading(false);
          } else if (n < AUTH_RETRIES.length) {
            timer = setTimeout(() => attempt(n + 1), AUTH_RETRIES[n]);
          } else {
            // Сервер так и не ответил: показываем сайт как гостю, но токен
            // не трогаем — при следующем открытии вход вернётся сам.
            setLoading(false);
          }
        });
    };
    attempt(0);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [token]);

  function login(nextToken, nextUser) {
    localStorage.setItem('shabashka_token', nextToken);
    setToken(nextToken);
    setUser(nextUser);
  }

  function logout() {
    localStorage.removeItem('shabashka_token');
    setToken(null);
    setUser(null);
  }

  async function refreshUser() {
    if (!token) return;
    const { user: freshUser } = await api.me(token);
    setUser(freshUser);
  }

  return (
    <AuthContext.Provider value={{ token, user, loading, login, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
