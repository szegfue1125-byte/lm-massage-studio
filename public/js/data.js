// Közös adatok – a weboldal és a szerver (/api/services) is innen olvassa.
// Árak és időtartamok: amíg null, az oldal "hamarosan" feliratot mutat.
// Ha megvannak, csak ezeket a mezőket kell kitölteni (pl. price: 12000, duration: 60).

export const STUDIO = {
  name: 'LM Massage Studio',
  owner: 'Makai Levente',
  phone: '+36 70 513 4971',
  phoneHref: 'tel:+36705134971',
  address: 'Nyíregyháza, Tompa Mihály utca 15.',
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=Ny%C3%ADregyh%C3%A1za%2C%20Tompa%20Mih%C3%A1ly%20utca%2015',
  slogan: 'Relaxálj. Töltődj fel.',
  firstVisitDiscount: 1000
};

export const SERVICES = [
  {
    id: 'sved',
    name: 'Svéd wellnessmasszázs',
    photo: 'assets/img/fotok/sved-wellnessmasszazs.jpg',
    text: 'Teljes testes, klasszikus masszázs hosszú, ritmikus fogásokkal. Oldja az izmok feszültségét, élénkíti a keringést, és mély, valódi ellazulást ad – a kikapcsolódás alapkezelése.',
    duration: null,
    price: null
  },
  {
    id: 'cellulit',
    name: 'Cellulitmasszázs',
    photo: 'assets/img/fotok/cellulitmasszazs.jpg',
    text: 'Célzott, intenzívebb technika a problémás területekre. Serkenti a helyi vér- és nyirokkeringést, és támogatja a bőr feszesebb, simább megjelenését.',
    duration: null,
    price: null
  },
  {
    id: 'kopolyozes',
    name: 'Köpölyözés',
    photo: 'assets/img/fotok/kopolyozes.jpg',
    text: 'Vákuumos kelyhekkel végzett, ősi eredetű kezelés. A szövetek fellazításával segíti a letapadt, feszes izmok oldását és a terület vérellátását.',
    duration: null,
    price: null
  },
  {
    id: 'tape',
    name: 'Kineziológiai tapasz',
    photo: 'assets/img/fotok/kineziologiai-tapasz.jpg',
    text: 'Rugalmas, bőrbarát tapasz, amely mozgás közben is támogatja az izmokat és az ízületeket. Sportolóknak és a mindennapok terheléséhez egyaránt.',
    duration: null,
    price: null
  }
];

export const formatPrice = (ft) =>
  ft == null ? null : new Intl.NumberFormat('hu-HU').format(ft) + ' Ft';
