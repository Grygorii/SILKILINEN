import type { PageLocale } from '@/lib/i18n-server';
import { DISPATCH_DAYS, RETURN_DAYS } from '@/lib/shippingSchema';

const dispatch = `${DISPATCH_DAYS.min}–${DISPATCH_DAYS.max}`;
const copy = {
  en: {
    delivery: `Orders normally dispatch in ${dispatch} business days; any current dispatch announcement takes precedence. UK parcels ship from Derry, and other orders ship from Donegal. Choose your country in the basket for delivery costs and an estimated arrival.`,
    returns: `Contact us within ${RETURN_DAYS} days of delivery to start a return. You pay return postage unless the item is faulty, damaged or incorrect.`,
    shippingLink: 'Delivery rates and times',
    returnsLink: 'Returns policy',
  },
  de: {
    delivery: `Versand normalerweise innerhalb von ${dispatch} Werktagen; aktuelle Hinweise zum Versand haben Vorrang. Lieferungen ins Vereinigte Königreich kommen aus Derry, alle anderen aus Donegal. Wähle dein Land im Warenkorb, um Versandkosten und Liefertermin zu sehen.`,
    returns: `Kontaktiere uns innerhalb von ${RETURN_DAYS} Tagen nach Lieferung, um eine Rückgabe zu starten. Du trägst die Rücksendekosten, außer bei defekten, beschädigten oder falsch gelieferten Artikeln.`,
    shippingLink: 'Versandkosten und Lieferzeiten',
    returnsLink: 'Rückgabebedingungen',
  },
  fr: {
    delivery: `Expédition normalement sous ${dispatch} jours ouvrés ; toute annonce d’expédition en cours prévaut. Les commandes britanniques partent de Derry, les autres de Donegal. Sélectionnez votre pays dans le panier pour voir les frais et la date de livraison estimée.`,
    returns: `Contactez-nous dans les ${RETURN_DAYS} jours suivant la livraison pour demander un retour. Les frais de retour sont à votre charge, sauf si l’article est défectueux, endommagé ou incorrect.`,
    shippingLink: 'Tarifs et délais de livraison',
    returnsLink: 'Politique de retour',
  },
  it: {
    delivery: `Spedizione normalmente entro ${dispatch} giorni lavorativi; eventuali avvisi di spedizione in corso hanno la precedenza. Gli ordini britannici partono da Derry, gli altri da Donegal. Seleziona il paese nel carrello per vedere le spese e la data di consegna stimata.`,
    returns: `Contattaci entro ${RETURN_DAYS} giorni dalla consegna per avviare un reso. Le spese di restituzione sono a tuo carico salvo in caso di articolo difettoso, danneggiato o errato.`,
    shippingLink: 'Costi e tempi di consegna',
    returnsLink: 'Politica di reso',
  },
  es: {
    delivery: `Envío normalmente en ${dispatch} días laborables; cualquier aviso de envío vigente tiene prioridad. Los pedidos al Reino Unido salen de Derry, y los demás de Donegal. Elige tu país en la cesta para ver los gastos y la fecha de entrega estimada.`,
    returns: `Contáctanos en los ${RETURN_DAYS} días siguientes a la entrega para solicitar una devolución. Tú pagas el envío de devolución salvo si el artículo es defectuoso, está dañado o es incorrecto.`,
    shippingLink: 'Tarifas y plazos de entrega',
    returnsLink: 'Política de devoluciones',
  },
};

export default function ProductDelivery({ locale }: { locale: PageLocale }) {
  const labels = copy[locale];
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <p style={{ margin: 0 }}>{labels.delivery} <a href="/shipping" style={{ textDecoration: 'underline' }}>{labels.shippingLink}</a></p>
      <p style={{ margin: 0 }}>{labels.returns} <a href="/returns" style={{ textDecoration: 'underline' }}>{labels.returnsLink}</a></p>
    </div>
  );
}
