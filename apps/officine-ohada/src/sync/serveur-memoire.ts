import { MAJ_DEFAUT } from './horloge';
import type { Changement, CleEnregistrement, MotifRefus, Refus, ServeurDistant } from './serveur';

export class ErreurReseau extends Error {
  constructor() {
    super('Réseau indisponible');
    this.name = 'ErreurReseau';
  }
}

interface Entree {
  changement: Changement;
  seq: number;
}

const cleDe = (table: string, cle: string) => `${table}\u0000${cle}`;
const CLE_CLOTURE = cleDe('meta', 'dateCloture');

function dateValide(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

type Donnees = {
  date?: unknown; valeur?: unknown; operationId?: string | null; valeurOrigine?: unknown; dateAcquisition?: unknown;
} | null;

/** Immobilisation recevable : valeur d'origine entière positive et date d'acquisition valide (comme 0002). */
const immobilisationValide = (d: NonNullable<Donnees>) => typeof d.valeurOrigine === 'number'
  && Number.isSafeInteger(d.valeurOrigine) && d.valeurOrigine > 0 && dateValide(d.dateAcquisition);

/**
 * Serveur en mémoire pour les tests, mêmes règles que la version SQL hors rôles et format de `maj` :
 * période clôturée, clôture qui ne recule pas, opération et écritures refusées ensemble, écritures
 * de clôture (`cl-…`) et à-nouveaux (`an-…`) écrits une seule fois.
 * `refuser` force le refus de clés données (pour simuler une règle côté serveur).
 */
export class ServeurMemoire implements ServeurDistant {
  private officines = new Map<string, Map<string, Entree>>();
  private compteur = 0;
  private coupe = false;
  private aRefuser = new Map<string, MotifRefus>();

  couper(oui: boolean): void {
    this.coupe = oui;
  }

  refuser(cles: CleEnregistrement[], motif: MotifRefus): void {
    for (const { table, cle } of cles) this.aRefuser.set(cleDe(table, cle), motif);
  }

  private magasin(officineId: string): Map<string, Entree> {
    let magasin = this.officines.get(officineId);
    if (!magasin) {
      magasin = new Map();
      this.officines.set(officineId, magasin);
    }
    return magasin;
  }

  async envoyer(officineId: string, changements: Changement[]): Promise<Refus[]> {
    if (this.coupe) throw new ErreurReseau();
    const magasin = this.magasin(officineId);
    const cloture = (magasin.get(CLE_CLOTURE)?.changement.donnees as Donnees)?.valeur as string | undefined;

    const decisions = changements.map((c) => {
      const stocke = magasin.get(cleDe(c.table, c.cle))?.changement;
      const d = c.donnees as Donnees;
      const ancien = stocke?.donnees as Donnees | undefined;
      const groupe = c.table === 'operations' ? c.cle
        : c.table === 'ecritures' ? (d ? d.operationId : ancien?.operationId) ?? null : null;
      let motif: MotifRefus | null = this.aRefuser.get(cleDe(c.table, c.cle)) ?? null;
      let maj = c.maj;
      let ecrire = true;
      const estCloture = c.table === 'meta' && c.cle === 'dateCloture';
      if (!motif && d && (c.table === 'operations' || c.table === 'ecritures') && !dateValide(d.date)) motif = 'changement_invalide';
      if (!motif && estCloture && (!d || !dateValide(d.valeur))) motif = 'changement_invalide';
      if (!motif && d && c.table === 'immobilisations' && !immobilisationValide(d)) motif = 'changement_invalide';
      // Écritures de clôture et à-nouveaux écrits une seule fois (comme 0003) ; renvoi identique ignoré.
      if (!motif && stocke && c.table === 'ecritures' && /^(an|cl)-/.test(c.cle)) {
        if (c.maj === stocke.maj) ecrire = false;
        else motif = 'periode_cloturee';
      } else if (!motif && estCloture && stocke && ancien) {
        const [v, vStocke] = [d!.valeur as string, ancien.valeur as string];
        if (v < vStocke) {
          if (c.maj > stocke.maj) motif = 'changement_invalide';
          else ecrire = false;
        } else if (c.maj <= stocke.maj) {
          if (v > vStocke) maj = stocke.maj;
          else ecrire = false;
        }
      } else if (!motif && stocke && c.maj <= stocke.maj) ecrire = false;
      if (!motif && ecrire && cloture && (c.table === 'operations' || c.table === 'ecritures')) {
        const dates = [d?.date, ancien?.date].filter((x): x is string => typeof x === 'string');
        if (dates.some((x) => x <= cloture)) motif = 'periode_cloturee';
      }
      return { c, groupe, motif, maj, ecrire };
    });

    const groupesRefuses = new Map<string, MotifRefus>();
    for (const { groupe, motif } of decisions) {
      if (groupe && motif && !groupesRefuses.has(groupe)) groupesRefuses.set(groupe, motif);
    }
    const refus: Refus[] = [];
    for (const dec of decisions) {
      const motif = dec.motif ?? (dec.groupe ? groupesRefuses.get(dec.groupe) : undefined);
      if (motif) {
        refus.push({ table: dec.c.table, cle: dec.c.cle, motif });
        continue;
      }
      if (!dec.ecrire) continue;
      const k = cleDe(dec.c.table, dec.c.cle);
      const existant = magasin.get(k)?.changement;
      const plusTardive = k === CLE_CLOTURE && existant
        && ((dec.c.donnees as Donnees)?.valeur as string) > ((existant.donnees as Donnees)?.valeur as string);
      if (existant && dec.maj <= existant.maj && !plusTardive) continue; // même clé deux fois dans le lot
      const donnees = dec.c.table === 'meta' && dec.c.donnees ? { ...(dec.c.donnees as object), maj: dec.maj } : dec.c.donnees;
      magasin.set(k, { changement: { ...dec.c, maj: dec.maj, donnees }, seq: ++this.compteur });
    }
    return refus;
  }

  async recevoir(
    officineId: string,
    curseur: number | null,
    limite: number,
  ): Promise<{ changements: Changement[]; curseur: number | null }> {
    if (this.coupe) throw new ErreurReseau();
    const depuis = curseur ?? 0;
    const entrees = [...(this.officines.get(officineId)?.values() ?? [])]
      .filter((e) => e.seq > depuis)
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limite);
    if (entrees.length === 0) return { changements: [], curseur };
    return {
      changements: entrees.map((e) => ({ ...e.changement })),
      curseur: entrees[entrees.length - 1].seq,
    };
  }

  async lire(officineId: string, cles: CleEnregistrement[]): Promise<Changement[]> {
    if (this.coupe) throw new ErreurReseau();
    const magasin = this.officines.get(officineId);
    return cles.map(({ table, cle }) => {
      const e = magasin?.get(cleDe(table, cle));
      return e ? { ...e.changement } : { table, cle, maj: MAJ_DEFAUT, donnees: null };
    });
  }
}
