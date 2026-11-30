import { useEffect, useState } from 'react';
import { useDepot, useStockagePersistant, useVersion } from './DepotContext';
import { useSync } from './SyncContext';
import { balance } from '../domain/balance';
import { formaterMontant, type Montant } from '../domain/montant';
import type { Operation, TypeOperation } from '../domain/types';

interface Chiffres {
  ventesJour: Montant;
  ventesMois: Montant;
  achatsMois: Montant;
  depensesMois: Montant;
  tresorerie: { id: string; libelle: string; solde: Montant }[];
}

const somme = (ops: Operation[], types: TypeOperation[]): Montant =>
  ops.filter((o) => types.includes(o.type)).reduce((t, o) => t + o.montantTTC, 0);

function dateIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function Accueil() {
  const depot = useDepot();
  const { version } = useVersion();
  const stockagePersistant = useStockagePersistant();
  const { role } = useSync();
  const [chiffres, setChiffres] = useState<Chiffres | null>(null);

  useEffect(() => {
    let actif = true;
    (async () => {
      const maintenant = new Date();
      const jour = dateIso(maintenant);
      const debutMois = `${jour.slice(0, 7)}-01`;
      const [mois, ecritures, comptes, parametres] = await Promise.all([
        depot.operations({ du: debutMois, au: jour.slice(0, 7) + '-31' }),
        depot.ecritures(),
        depot.comptes(),
        depot.parametres(),
      ]);
      const { lignes } = balance(ecritures, comptes);
      const tresorerie = parametres.modesPaiement.map((m) => {
        const l = lignes.find((x) => x.compte === m.compte);
        return { id: m.id, libelle: m.libelle, solde: l ? l.soldeDebiteur - l.soldeCrediteur : 0 };
      });
      const ventes: TypeOperation[] = ['vente_jour', 'vente_credit'];
      if (actif) {
        setChiffres({
          ventesJour: somme(mois.filter((o) => o.date === jour), ventes),
          ventesMois: somme(mois, ventes),
          achatsMois: somme(mois, ['achat']),
          depensesMois: somme(mois, ['depense']),
          tresorerie,
        });
      }
    })();
    return () => { actif = false; };
  }, [depot, version]);

  if (!chiffres) return <p className="chargement">Chargement…</p>;
  const cartes: [string, Montant][] = [
    ['Ventes du jour', chiffres.ventesJour],
    ['Ventes du mois', chiffres.ventesMois],
    ['Achats du mois', chiffres.achatsMois],
    ['Dépenses du mois', chiffres.depensesMois],
  ];
  return (
    <>
      {stockagePersistant === false && (
        <p className="carte avis" role="note">
          Vos données sont gardées sur cet appareil. Pensez à télécharger une sauvegarde régulièrement (Paramètres → Sauvegarde).
        </p>
      )}
      <div className="grille">
        {cartes.map(([titre, m]) => (
          <section key={titre} className="carte">
            <h2>{titre}</h2>
            <p className="montant">{formaterMontant(m)}</p>
          </section>
        ))}
      </div>
      <h2 className="sous-titre">Trésorerie</h2>
      <div className="grille">
        {chiffres.tresorerie.map((t) => (
          <section key={t.id} className="carte">
            <h2>{t.libelle}</h2>
            <p className="montant">{formaterMontant(t.solde)}</p>
          </section>
        ))}
      </div>
      <p className="liens">
        {role !== 'saisie' && (
          <>
            <a className="bouton" href="#/etats">États financiers</a>
            <a className="bouton" href="#/immobilisations">Immobilisations</a>
            <a className="bouton" href="#/cloture">Clôture</a>
            <a className="bouton" href="#/ouverture">Soldes d'ouverture</a>
            <a className="bouton" href="#/parametres">Paramètres</a>
          </>
        )}
        <a className="bouton secondaire" href="#/compte">Compte et synchronisation</a>
      </p>
    </>
  );
}
