import { ErreurSaisie } from '../../domain/ecritures';

/** Identifiant sûr (minuscules, chiffres, tirets bas) tiré d'un libellé : « Moov Money » → « moov_money ». */
export function identifiant(libelle: string): string {
  return libelle
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const messageErreur = (e: unknown, repli = 'Enregistrement impossible. Réessayez.') =>
  e instanceof ErreurSaisie ? e.message : repli;
