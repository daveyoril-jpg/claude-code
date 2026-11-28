import { useEffect, useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import type { Categorie, Compte, Ecriture, Parametres as ParametresDonnees } from '../domain/types';
import type { Montant } from '../domain/montant';
import { General } from './parametres/General';
import { ModesPaiement } from './parametres/ModesPaiement';
import { CategoriesComptes } from './parametres/CategoriesComptes';
import { Cloture } from './parametres/Cloture';
import { Sauvegarde } from './parametres/Sauvegarde';

interface Donnees { parametres: ParametresDonnees; comptes: Compte[]; categories: Categorie[]; ecritures: Ecriture[] }

/** Chiffre d'affaires HT de l'exercice : crédit moins débit sur les comptes 70. */
function chiffreAffaires(ecritures: Ecriture[], p: ParametresDonnees): Montant {
  let ca = 0;
  for (const e of ecritures) {
    if (e.date < p.exercice.debut || e.date > p.exercice.fin) continue;
    for (const l of e.lignes) if (l.compte.startsWith('70')) ca += l.credit - l.debit;
  }
  return ca;
}

export function Parametres() {
  const depot = useDepot();
  const { version } = useVersion();
  const [donnees, setDonnees] = useState<Donnees | null>(null);

  useEffect(() => {
    let actif = true;
    Promise.all([depot.parametres(), depot.comptes(), depot.categories(), depot.ecritures()]).then(
      ([parametres, comptes, categories, ecritures]) => { if (actif) setDonnees({ parametres, comptes, categories, ecritures }); },
    );
    return () => { actif = false; };
  }, [depot, version]);

  if (!donnees) return <p className="chargement">Chargement…</p>;
  const { parametres, comptes, categories, ecritures } = donnees;

  return (
    <div className="parametres">
      <General parametres={parametres} caHT={chiffreAffaires(ecritures, parametres)} />
      <ModesPaiement parametres={parametres} comptes={comptes} />
      <CategoriesComptes categories={categories} comptes={comptes} />
      <Cloture />
      <Sauvegarde />
      <p className="liens"><a className="bouton secondaire" href="#/compte">Compte et synchronisation</a></p>
    </div>
  );
}
