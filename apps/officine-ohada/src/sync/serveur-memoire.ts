import type { Changement, ServeurDistant } from './serveur';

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

/** Serveur en mémoire pour les tests, même règle que la version SQL. */
export class ServeurMemoire implements ServeurDistant {
  private officines = new Map<string, Map<string, Entree>>();
  private compteur = 0;
  private coupe = false;

  couper(oui: boolean): void {
    this.coupe = oui;
  }

  async envoyer(officineId: string, changements: Changement[]): Promise<void> {
    if (this.coupe) throw new ErreurReseau();
    let magasin = this.officines.get(officineId);
    if (!magasin) {
      magasin = new Map();
      this.officines.set(officineId, magasin);
    }
    for (const changement of changements) {
      const k = `${changement.table}\u0000${changement.cle}`;
      const existant = magasin.get(k);
      if (existant && changement.maj <= existant.changement.maj) continue;
      magasin.set(k, { changement: { ...changement }, seq: ++this.compteur });
    }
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
}
