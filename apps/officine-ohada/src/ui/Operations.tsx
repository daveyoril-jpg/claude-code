import { useCallback, useEffect, useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { FormulaireOperation, LIBELLES_TYPES } from './FormulaireOperation';
import { ErreurSaisie } from '../domain/ecritures';
import { formaterDate, formaterMontant } from '../domain/montant';
import type { Categorie, Operation, TypeOperation } from '../domain/types';

export function Operations() {
  const depot = useDepot();
  const { version, rafraichir } = useVersion();
  const [du, setDu] = useState('');
  const [au, setAu] = useState('');
  const [type, setType] = useState<TypeOperation | ''>('');
  const [liste, setListe] = useState<Operation[] | null>(null);
  const [categories, setCategories] = useState<Categorie[]>([]);
  const [cloture, setCloture] = useState<string | null>(null);
  const [enEdition, setEnEdition] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');

  useEffect(() => {
    let actif = true;
    (async () => {
      const [ops, cats, c] = await Promise.all([
        depot.operations({ du: du || undefined, au: au || undefined, type: type || undefined }),
        depot.categories(),
        depot.dateCloture(),
      ]);
      if (!actif) return;
      setListe([...ops].reverse());
      setCategories(cats);
      setCloture(c);
    })();
    return () => { actif = false; };
  }, [depot, version, du, au, type]);

  const supprimer = useCallback(async (op: Operation) => {
    if (!window.confirm(`Supprimer l'opération « ${op.libelle} » du ${formaterDate(op.date)} ?`)) return;
    setErreur('');
    try {
      await depot.supprimerOperation(op.id);
      rafraichir();
    } catch (err) {
      setErreur(err instanceof ErreurSaisie ? err.message : 'Suppression impossible.');
    }
  }, [depot, rafraichir]);

  return (
    <>
      <div className="carte filtres">
        <label className="champ"><span>Du</span><input type="date" value={du} onChange={(e) => setDu(e.target.value)} /></label>
        <label className="champ"><span>Au</span><input type="date" value={au} onChange={(e) => setAu(e.target.value)} /></label>
        <label className="champ">
          <span>Type</span>
          <select value={type} onChange={(e) => setType(e.target.value as TypeOperation | '')}>
            <option value="">Tous les types</option>
            {(Object.keys(LIBELLES_TYPES) as TypeOperation[]).map((t) => <option key={t} value={t}>{LIBELLES_TYPES[t]}</option>)}
          </select>
        </label>
      </div>
      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      {liste === null && <p className="chargement">Chargement…</p>}
      {liste?.length === 0 && <p className="carte">Aucune opération sur cette période.</p>}
      <ul className="operations">
        {liste?.map((op) => {
          const cloturee = !!cloture && op.date <= cloture;
          if (enEdition === op.id) {
            return (
              <li key={op.id}>
                <FormulaireOperation
                  type={op.type} initiale={op}
                  onEnregistre={() => setEnEdition(null)}
                  onAnnuler={() => setEnEdition(null)}
                />
              </li>
            );
          }
          return (
            <li key={op.id} className="carte operation">
              <div className="operation-tete">
                <span>{formaterDate(op.date)}</span>
                <strong className="montant">{formaterMontant(op.montantTTC)}</strong>
              </div>
              <p className="operation-libelle">{op.libelle}</p>
              <p className="operation-detail">
                {categories.find((c) => c.id === op.categorieId)?.libelle ?? op.categorieId} · {LIBELLES_TYPES[op.type]}
              </p>
              <div className="actions">
                <button type="button" className="bouton secondaire" disabled={cloturee} onClick={() => setEnEdition(op.id)}>Modifier</button>
                <button type="button" className="bouton danger" disabled={cloturee} onClick={() => supprimer(op)}>Supprimer</button>
                {cloturee && <span className="cloture">Période clôturée</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
