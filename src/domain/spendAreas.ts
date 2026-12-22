/**
 * Built-in spending areas and their keywords (Costa Rica first). Lower case, no accents;
 * a keyword is one word or a phrase of whole words. See docs/WEAK_SPOTS.md.
 */
export type Nature = 'essential' | 'flexible' | 'treat';
export interface Area { id: string; label: string; nature: Nature; keywords: string[] }

export const NATURE_WEIGHT: Record<Nature, number> = { essential: 0.4, flexible: 0.8, treat: 1 };
export const NATURE_LABEL: Record<Nature, string> = { essential: 'Essential', flexible: 'Flexible', treat: 'Treat' };

export const AREAS: Area[] = [
  { id: 'delivery', label: 'Food delivery', nature: 'treat', keywords: ['uber eats', 'ubereats', 'rappi', 'pedidosya', 'pedidos ya', 'didi food', 'glovo', 'delivery', 'domicilio', 'a domicilio'] },
  { id: 'fastfood', label: 'Fast food', nature: 'treat', keywords: ['mcdonald', 'mcdonalds', 'mc donalds', 'burger king', 'kfc', 'taco bell', 'pizza hut', 'dominos', 'papa johns', 'little caesars', 'subway', 'wendys', 'popeyes', 'carls jr', 'rostipollos', 'pollo', 'pizza', 'hamburguesa', 'burger', 'fast food', 'comida rapida'] },
  { id: 'dining', label: 'Dining out', nature: 'treat', keywords: ['restaurante', 'restaurant', 'soda', 'marisqueria', 'sushi', 'asados', 'parrillada', 'buffet', 'bistro', 'dining', 'cena', 'almuerzo', 'brunch', 'food', 'comida', 'dining out'] },
  { id: 'coffee', label: 'Coffee & snacks', nature: 'treat', keywords: ['starbucks', 'cafe', 'coffee', 'cafeteria', 'britt', 'panaderia', 'reposteria', 'helados', 'pops', 'heladeria', 'snack', 'snacks', 'dona', 'donas', 'krispy'] },
  { id: 'alcohol', label: 'Bars & alcohol', nature: 'treat', keywords: ['bar', 'pub', 'cerveza', 'birra', 'licorera', 'licores', 'licor', 'imperial', 'cerveceria', 'discoteca', 'antro', 'club'] },
  { id: 'convenience', label: 'Convenience stores', nature: 'flexible', keywords: ['am pm', 'ampm', 'fresh market', 'vindi', 'musmanni', 'minisuper', 'mini super', 'pulperia', 'oxxo', 'super express'] },
  { id: 'groceries', label: 'Groceries', nature: 'essential', keywords: ['walmart', 'maxi pali', 'maxipali', 'pali', 'mas x menos', 'masxmenos', 'automercado', 'auto mercado', 'pricesmart', 'price smart', 'megasuper', 'mega super', 'perimercados', 'super', 'supermercado', 'groceries', 'grocery', 'mercado', 'feria', 'carniceria', 'verduleria'] },
  { id: 'rides', label: 'Ride apps & taxis', nature: 'flexible', keywords: ['uber', 'didi', 'indriver', 'in driver', 'taxi', 'cabify', 'ride'] },
  { id: 'fuel', label: 'Fuel & car', nature: 'essential', keywords: ['gasolinera', 'gasolina', 'combustible', 'delta', 'puma energy', 'total energies', 'servicentro', 'fuel', 'gas station', 'parqueo', 'parking', 'peaje', 'lavacar', 'llantas', 'taller', 'riteve', 'marchamo'] },
  { id: 'transport', label: 'Bus & transport', nature: 'essential', keywords: ['bus', 'sinpe tp', 'fare', 'autobus', 'tren', 'incofer', 'transporte', 'transportation', 'pasaje'] },
  { id: 'online', label: 'Online shopping', nature: 'flexible', keywords: ['amazon', 'aliexpress', 'temu', 'shein', 'ebay', 'mercado libre', 'mercadolibre', 'wish', 'etsy', 'mlc', 'shipping', 'courier', 'jetbox', 'aeropost', 'casillero', 'importacion', 'imports'] },
  { id: 'clothes', label: 'Clothes & shoes', nature: 'flexible', keywords: ['zara', 'h m', 'hm', 'bershka', 'pull bear', 'stradivarius', 'nike', 'adidas', 'puma store', 'forever 21', 'universal', 'payless', 'ropa', 'zapatos', 'tenis', 'clothes', 'shoes', 'boutique', 'tienda de ropa'] },
  { id: 'beauty', label: 'Beauty & personal care', nature: 'flexible', keywords: ['peluqueria', 'barberia', 'barber', 'salon', 'unas', 'spa', 'maquillaje', 'perfume', 'perfumeria', 'cosmetic', 'cosmeticos', 'sephora', 'beauty', 'personal'] },
  { id: 'electronics', label: 'Electronics & gadgets', nature: 'flexible', keywords: ['apple store', 'istore', 'best buy', 'gollo', 'monge', 'el verdugo', 'extreme tech', 'intelec', 'celular', 'telefono', 'laptop', 'audifonos', 'gadget', 'electronics', 'tech'] },
  { id: 'subscriptions', label: 'Subscriptions & apps', nature: 'flexible', keywords: ['netflix', 'spotify', 'disney', 'hbo', 'hbo max', 'prime video', 'youtube', 'apple com', 'icloud', 'google', 'google one', 'chatgpt', 'openai', 'microsoft', 'office 365', 'adobe', 'canva', 'crunchyroll', 'paramount', 'star plus', 'subscription', 'suscripcion', 'subscriptions'] },
  { id: 'gaming', label: 'Games', nature: 'treat', keywords: ['steam', 'playstation', 'psn', 'xbox', 'nintendo', 'epic games', 'riot', 'valorant', 'fortnite', 'roblox', 'twitch', 'game', 'games', 'juego', 'juegos', 'gaming'] },
  { id: 'entertainment', label: 'Going out & fun', nature: 'treat', keywords: ['cine', 'cinepolis', 'cinemark', 'nova cinemas', 'concierto', 'concert', 'teatro', 'entradas', 'ticket', 'tickets', 'eticket', 'boleteria', 'evento', 'fiesta', 'bowling', 'boliche', 'karaoke', 'entertainment'] },
  { id: 'gifts', label: 'Gifts', nature: 'flexible', keywords: ['regalo', 'regalos', 'gift', 'gifts', 'cumpleanos', 'flores', 'floristeria'] },
  { id: 'travel', label: 'Trips', nature: 'treat', keywords: ['hotel', 'airbnb', 'booking', 'hostal', 'vuelo', 'avianca', 'volaris', 'copa', 'sansa', 'tour', 'vacaciones'] },
  { id: 'lottery', label: 'Lottery & betting', nature: 'treat', keywords: ['loteria', 'chances', 'tiempos', 'apuesta', 'casino', 'bet', 'betting'] },
  { id: 'tobacco', label: 'Tobacco & vape', nature: 'treat', keywords: ['vape', 'cigarros', 'tabaco', 'puros'] },
  { id: 'pets', label: 'Pets', nature: 'essential', keywords: ['veterinaria', 'veterinario', 'vet', 'mascota', 'pet', 'pets', 'dog chow', 'purina', 'concentrado'] },
  { id: 'health', label: 'Pharmacy & health', nature: 'essential', keywords: ['farmacia', 'fischel', 'la bomba', 'sucre', 'pharmacy', 'medico', 'clinica', 'laboratorio', 'dentista', 'optica', 'health', 'medical'] },
  { id: 'home', label: 'Home & hardware', nature: 'flexible', keywords: ['epa', 'el lagar', 'ferreteria', 'construplaza', 'cemaco', 'pequeno mundo', 'ikea', 'muebles', 'home', 'hogar', 'decoracion'] },
  { id: 'utilities', label: 'Bills & utilities', nature: 'essential', keywords: ['ice', 'kolbi', 'claro', 'liberty', 'tigo', 'cnfl', 'aya', 'electricidad', 'luz', 'agua', 'internet', 'cable', 'telefonia', 'cellphone', 'rent', 'alquiler', 'house rent'] },
  { id: 'fitness', label: 'Gym & sports', nature: 'flexible', keywords: ['gym', 'gimnasio', 'smart fit', 'crossfit', 'fitness', 'yoga', 'deporte', 'sports'] },
  { id: 'education', label: 'Courses & books', nature: 'flexible', keywords: ['curso', 'udemy', 'coursera', 'platzi', 'libreria', 'libro', 'libros', 'universidad', 'matricula', 'book', 'books', 'education'] },
];

export const AREA_BY_ID = new Map(AREAS.map((a) => [a.id, a]));
