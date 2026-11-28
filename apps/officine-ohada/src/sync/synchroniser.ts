import type { Depot } from '../data/depot';
import type { Changement, ServeurDistant } from './serveur';

export const LOT_ENVOI = 200;
export const LOT_RECEPTION = 500;
const CLE_CURSEUR = 'curseurSync';

type EnAttente = { changement: Changement; ns: number[] };

/**
 * Synchronise dans les deux sens : envoie la file locale, puis tire les versions distantes
 * depuis le dernier curseur jusqu'à un lot vide. Une erreur réseau est propagée ; seuls les lots
 * traités sont retirés de la file et le curseur n'avance qu'après application d'un lot.
 * Un changement refusé par le serveur est remplacé par la version du serveur et noté dans les refus
 * de l'appareil ; la synchronisation continue.
 */
export async function synchroniser(
  depot: Depot,
  serveur: ServeurDistant,
  officineId: string,
): Promise<{ envoyes: number; recus: number; refuses: number }> {
  // `recus` = changements réellement appliqués (ni nos propres versions renvoyées, ni les versions perdantes).
  let envoyes = 0;
  let refuses = 0;
  for (const lot of lotsEnvoi(await depot.changementsEnFile())) {
    const refus = await serveur.envoyer(officineId, lot.map((e) => e.changement));
    if (refus.length > 0) {
      // Lues avant de vider la file : une coupure ici laisse le lot en file, renvoyé sans dommage.
      const versions = await serveur.lire(officineId, refus.map(({ table, cle }) => ({ table, cle })));
      await depot.appliquerRefus(refus, versions);
    }
    await depot.retirerDeFile(lot.flatMap((e) => e.ns));
    envoyes += lot.length - refus.length;
    refuses += refus.length;
  }

  let recus = 0;
  let curseur = (await depot.lireMeta<number>(CLE_CURSEUR)) ?? null;
  for (;;) {
    const r = await serveur.recevoir(officineId, curseur, LOT_RECEPTION);
    if (r.changements.length === 0) break;
    recus += await depot.appliquerDistants(r.changements);
    curseur = r.curseur;
    await depot.ecrireMeta(CLE_CURSEUR, curseur);
  }
  return { envoyes, recus, refuses };
}

/**
 * Regroupe une opération et ses écritures (par `operationId`, ou par `maj` pour une écriture supprimée)
 * puis remplit des lots d'au plus `LOT_ENVOI` changements sans jamais couper un groupe.
 * Un groupe plus grand qu'un lot part seul.
 */
function lotsEnvoi(enAttente: EnAttente[]): EnAttente[][] {
  const operationParMaj = new Map<string, string>();
  for (const e of enAttente) {
    if (e.changement.table === 'operations') operationParMaj.set(e.changement.maj, e.changement.cle);
  }
  const groupes = new Map<string, EnAttente[]>();
  for (const e of enAttente) {
    const { table, cle, maj, donnees } = e.changement;
    let k = `${table}\u0000${cle}`;
    if (table === 'operations') k = `op\u0000${cle}`;
    else if (table === 'ecritures') {
      const opId = donnees === null ? operationParMaj.get(maj) : (donnees as { operationId: string | null }).operationId;
      if (opId) k = `op\u0000${opId}`;
      else if (donnees === null) k = `maj\u0000${maj}`;
    }
    const g = groupes.get(k);
    if (g) g.push(e);
    else groupes.set(k, [e]);
  }

  const lots: EnAttente[][] = [];
  let courant: EnAttente[] = [];
  for (const g of groupes.values()) {
    // L'opération d'abord : le serveur la numérote avant ses écritures.
    g.sort((a, b) => Number(b.changement.table === 'operations') - Number(a.changement.table === 'operations'));
    if (courant.length > 0 && courant.length + g.length > LOT_ENVOI) {
      lots.push(courant);
      courant = [];
    }
    courant.push(...g);
  }
  if (courant.length > 0) lots.push(courant);
  return lots;
}
