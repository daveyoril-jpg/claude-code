import { AVERTISSEMENT, verifierControles, type DonneesEtats } from '../etats/assembler';
import { versClasseur } from './excel';
import { lignesEntete, sectionsEtats, type Cellule } from './etats-tableaux';

/**
 * Classeur des états : une feuille par état (en-tête d'identité, tableau, avertissement) et une feuille
 * « Contrôles ». Les montants restent des cellules numériques ; un N-1 inconnu laisse la cellule vide.
 * Refusé (ErreurSaisie) si un contrôle est en échec.
 */
export function exporterEtatsExcel(d: DonneesEtats): ArrayBuffer {
  verifierControles(d.controles);
  const entete: Cellule[][] = lignesEntete(d).map((l) => [l]);
  return versClasseur(sectionsEtats(d).map((s) => {
    const lignes: Cellule[][] = [...entete, [], [s.titre]];
    for (const t of s.tableaux) {
      lignes.push([]);
      if (t.sousTitre) lignes.push([t.sousTitre]);
      lignes.push(t.colonnes, ...t.lignes.map((l) => l.cellules));
    }
    lignes.push([], [AVERTISSEMENT]);
    return { nom: s.feuille, lignes };
  }));
}
