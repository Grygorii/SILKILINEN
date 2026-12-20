import type { PageLocale } from './i18n';

// Turn off once the studio confirms normal dispatch has resumed.
export const HOLIDAY_DISPATCH_ACTIVE = true;

export const holidayDispatchCopy = {
  en: {
    title: 'Holiday dispatch',
    message: 'Orders are open. We expect to start dispatching new orders in mid-January 2027.',
    transit: 'Delivery estimates start when your parcel is dispatched.',
  },
  de: {
    title: 'Versand über die Feiertage',
    message: 'Bestellungen sind weiterhin möglich. Neue Bestellungen versenden wir voraussichtlich ab Mitte Januar 2027.',
    transit: 'Die voraussichtliche Lieferzeit beginnt mit dem Versand.',
  },
  fr: {
    title: 'Expéditions pendant les fêtes',
    message: 'Vous pouvez toujours commander. Les nouvelles commandes devraient être expédiées à partir de la mi-janvier 2027.',
    transit: 'Les délais de livraison estimés commencent à l’expédition.',
  },
  it: {
    title: 'Spedizioni durante le feste',
    message: 'Puoi continuare a ordinare. Prevediamo di spedire i nuovi ordini a partire da metà gennaio 2027.',
    transit: 'I tempi di consegna stimati decorrono dalla spedizione.',
  },
  es: {
    title: 'Envíos durante las fiestas',
    message: 'Puedes seguir haciendo pedidos. Prevemos empezar a enviar los nuevos pedidos a mediados de enero de 2027.',
    transit: 'Los plazos de entrega estimados empiezan cuando se envía el paquete.',
  },
} satisfies Record<PageLocale, { title: string; message: string; transit: string }>;
