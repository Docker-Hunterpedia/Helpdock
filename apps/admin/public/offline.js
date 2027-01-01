/*
 * Words and theme for the offline page. The language and theme rules are
 * `index.html`'s, with the same two storage keys.
 */
(() => {
  const TEXTS = {
    en: {
      retry: 'Try again',
      offline: [
        'You’re offline',
        'Helpdock opens as soon as you’re connected again. Tickets are never saved on this device.',
      ],
      unreachable: [
        'Helpdock can’t be reached',
        'Your internet works, but the Helpdock server isn’t answering. Try again in a moment.',
      ],
    },
    ar: {
      retry: 'إعادة المحاولة',
      offline: [
        'أنت غير متصل بالإنترنت',
        'سيفتح Helpdock فور عودة الاتصال. لا تُحفظ التذاكر على هذا الجهاز أبدًا.',
      ],
      unreachable: [
        'تعذّر الوصول إلى Helpdock',
        'اتصالك بالإنترنت يعمل، لكن خادم Helpdock لا يستجيب. حاول مجددًا بعد قليل.',
      ],
    },
  };

  const read = (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };

  const stored = read('helpdock.admin.locale');
  const navigatorLocale = (navigator.language || '').toLowerCase();
  const locale =
    stored === 'en' || stored === 'ar' ? stored : navigatorLocale.startsWith('ar') ? 'ar' : 'en';

  const theme = read('helpdock.admin.theme');
  const mode =
    theme === 'light' || theme === 'dark'
      ? theme
      : matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';

  const root = document.documentElement;
  root.lang = locale;
  root.dir = locale === 'ar' ? 'rtl' : 'ltr';
  root.dataset.theme = mode;

  const words = TEXTS[locale];
  const put = (id, text) => {
    document.getElementById(id).textContent = text;
  };
  const show = () => {
    const [title, message] = navigator.onLine ? words.unreachable : words.offline;
    put('title', title);
    put('message', message);
  };

  put('retry-label', words.retry);
  show();
  document.getElementById('retry').addEventListener('click', () => location.reload());
  addEventListener('offline', show);
  // The address bar still holds the page that failed, so this opens it.
  // The event can come before requests get through again, and a reload that
  // fails would not be retried, so the network is given a moment.
  addEventListener('online', () => setTimeout(() => location.reload(), 1000));
})();
