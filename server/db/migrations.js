// Adatbázis-migrációk. SOHA ne módosíts egy már lefutott migrációt – mindig újat adj a lista végére.
// A dátumok/időpontok a stúdió helyi idejében (Europe/Budapest) tárolódnak:
//   date = 'YYYY-MM-DD', start_min/end_min = perc éjfél óta. A létrehozási időbélyegek UTC ISO formátumúak.

export const MIGRATIONS = [
  {
    id: 1,
    name: 'alap_sema',
    sql: `
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('admin','customer')),
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(kind, user_id);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  registered INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  duration_min INTEGER,
  price INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  photo TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE,
  manage_token_hash TEXT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  service_id TEXT NOT NULL REFERENCES services(id),
  service_name TEXT NOT NULL,
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  price INTEGER,
  discount INTEGER NOT NULL DEFAULT 0,
  final_price INTEGER,
  coupon_code TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','completed','cancelled','no_show')),
  paid INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT,
  customer_note TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'web',
  google_event_id TEXT,
  reminded_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (end_min > start_min)
);
CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(date, start_min);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'general' CHECK (kind IN ('general','first_visit')),
  discount_type TEXT NOT NULL CHECK (discount_type IN ('amount','percent')),
  value INTEGER NOT NULL CHECK (value > 0),
  valid_from TEXT,
  valid_to TEXT,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  customer_id INTEGER REFERENCES customers(id),
  first_booking_only INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  coupon_id INTEGER NOT NULL REFERENCES coupons(id),
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  reverted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_redemptions_coupon ON coupon_redemptions(coupon_id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS time_off (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  start_min INTEGER,
  end_min INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  booking_id INTEGER,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  keys TEXT NOT NULL DEFAULT '{}',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at)
`
  },
  {
    id: 2,
    name: 'alap_szolgaltatasok',
    // Árak és időtartamok szándékosan üresek: Levente állítja be az adminban.
    seed: async (q, now) => {
      const rows = [
        ['sved', 'Svéd wellnessmasszázs', 'Teljes testes, klasszikus masszázs hosszú, ritmikus fogásokkal. Oldja az izmok feszültségét, élénkíti a keringést, és mély, valódi ellazulást ad – a kikapcsolódás alapkezelése.', 1, 'assets/img/fotok/sved-wellnessmasszazs.jpg'],
        ['cellulit', 'Cellulitmasszázs', 'Célzott, intenzívebb technika a problémás területekre. Serkenti a helyi vér- és nyirokkeringést, és támogatja a bőr feszesebb, simább megjelenését.', 2, 'assets/img/fotok/cellulitmasszazs.jpg'],
        ['kopolyozes', 'Köpölyözés', 'Vákuumos kelyhekkel végzett, ősi eredetű kezelés. A szövetek fellazításával segíti a letapadt, feszes izmok oldását és a terület vérellátását.', 3, 'assets/img/fotok/kopolyozes.jpg'],
        ['tape', 'Kineziológiai tapasz', 'Rugalmas, bőrbarát tapasz, amely mozgás közben is támogatja az izmokat és az ízületeket. Sportolóknak és a mindennapok terheléséhez egyaránt.', 4, 'assets/img/fotok/kineziologiai-tapasz.jpg']
      ];
      for (const [id, name, description, sort, photo] of rows) {
        await q('INSERT OR IGNORE INTO services (id, name, description, duration_min, price, active, sort, photo, updated_at) VALUES (?, ?, ?, NULL, NULL, 1, ?, ?, ?)', [id, name, description, sort, photo, now]);
      }
    }
  }
];
