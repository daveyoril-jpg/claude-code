import { useState, type FormEvent } from 'react';
import { useDepot, useVersion } from '../DepotContext';
import { LIBELLES_TYPES } from '../FormulaireOperation';
import type { Categorie, Compte, TypeOperation } from '../../domain/types';
import { identifiant, messageErreur } from './outils';

interface Props { categories: Categorie[]; comptes: Compte[] }

const TYPES = Object.keys(LIBELLES_TYPES) as TypeOperation[];

export function CategoriesComptes({ categories, comptes }: Props) {
  return (
    <>
      <SectionComptes comptes={comptes} />
      <SectionCategories categories={categories} comptes={comptes} />
    </>
  );
}

function SectionComptes({ comptes }: { comptes: Compte[] }) {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [numero, setNumero] = useState('');
  const [libelle, setLibelle] = useState('');
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    setErreur('');
    setMessage('');
    const n = numero.trim();
    if (!/^\d{2,}$/.test(n)) return setErreur('Indiquez un numéro de compte (chiffres uniquement).');
    if (!libelle.trim()) return setErreur('Indiquez le libellé du compte.');
    try {
      await depot.enregistrerCompte({ numero: n, libelle: libelle.trim(), classe: Number(n[0]) });
      setMessage('Compte enregistré');
      setNumero('');
      setLibelle('');
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  }

  const tries = [...comptes].sort((a, b) => a.numero.localeCompare(b.numero));
  return (
    <form className="carte formulaire" onSubmit={enregistrer} noValidate>
      <h2>Comptes</h2>
      <details>
        <summary>{comptes.length} comptes</summary>
        <ul className="liste-simple">
          {tries.map((c) => (
            <li key={c.numero}>
              <span>{c.numero} - {c.libelle}</span>
              <button type="button" className="bouton secondaire" aria-label={`Modifier le compte ${c.numero}`}
                onClick={() => { setNumero(c.numero); setLibelle(c.libelle); setMessage(''); setErreur(''); }}>
                Modifier
              </button>
            </li>
          ))}
        </ul>
      </details>
      <label className="champ"><span>Numéro du compte</span>
        <input type="text" inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value)} /></label>
      <label className="champ"><span>Libellé du compte</span>
        <input type="text" value={libelle} onChange={(e) => setLibelle(e.target.value)} /></label>
      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      {message && <p role="status" className="succes">{message}</p>}
      <div className="actions"><button type="submit" className="bouton">Enregistrer le compte</button></div>
    </form>
  );
}

function SectionCategories({ categories, comptes }: Props) {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [edition, setEdition] = useState<string | null>(null);
  const [libelle, setLibelle] = useState('');
  const [type, setType] = useState<TypeOperation>('depense');
  const [compte, setCompte] = useState('');
  const [tva, setTva] = useState<Categorie['tva']>('exonere');
  const [medicament, setMedicament] = useState(false);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');

  function reinitialiser() {
    setEdition(null); setLibelle(''); setType('depense'); setCompte(''); setTva('exonere'); setMedicament(false);
  }

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    setErreur('');
    setMessage('');
    const nom = libelle.trim();
    if (!nom) return setErreur('Indiquez le libellé de la catégorie.');
    if (!compte) return setErreur('Choisissez le compte de la catégorie.');
    const id = edition ?? identifiant(nom);
    if (!id) return setErreur('Le libellé doit contenir au moins une lettre ou un chiffre.');
    if (!edition && categories.some((c) => c.id === id)) return setErreur('Une catégorie portant ce nom existe déjà.');
    const categorie: Categorie = { id, libelle: nom, type, compte, tva, ...(medicament ? { medicament: true } : {}) };
    try {
      await depot.enregistrerCategorie(categorie);
      setMessage(edition ? 'Catégorie modifiée' : 'Catégorie ajoutée');
      reinitialiser();
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  }

  const triees = [...comptes].sort((a, b) => a.numero.localeCompare(b.numero));
  return (
    <form className="carte formulaire" onSubmit={enregistrer} noValidate>
      <h2>Catégories</h2>
      <details>
        <summary>{categories.length} catégories</summary>
        <ul className="liste-simple">
          {categories.map((c) => (
            <li key={c.id}>
              <span>{c.libelle} ({LIBELLES_TYPES[c.type]}, compte {c.compte})</span>
              <button type="button" className="bouton secondaire" aria-label={`Modifier la catégorie ${c.libelle}`}
                onClick={() => {
                  setEdition(c.id); setLibelle(c.libelle); setType(c.type); setCompte(c.compte);
                  setTva(c.tva); setMedicament(!!c.medicament); setMessage(''); setErreur('');
                }}>
                Modifier
              </button>
            </li>
          ))}
        </ul>
      </details>
      <label className="champ"><span>Libellé de la catégorie</span>
        <input type="text" value={libelle} onChange={(e) => setLibelle(e.target.value)} /></label>
      <label className="champ"><span>Type de la catégorie</span>
        <select value={type} onChange={(e) => setType(e.target.value as TypeOperation)}>
          {TYPES.map((t) => <option key={t} value={t}>{LIBELLES_TYPES[t]}</option>)}
        </select></label>
      <label className="champ"><span>Compte de la catégorie</span>
        <select value={compte} onChange={(e) => setCompte(e.target.value)}>
          <option value="">(choisir)</option>
          {triees.map((c) => <option key={c.numero} value={c.numero}>{c.numero} - {c.libelle}</option>)}
        </select></label>
      <label className="champ"><span>TVA de la catégorie</span>
        <select value={tva} onChange={(e) => setTva(e.target.value as Categorie['tva'])}>
          <option value="exonere">Exonérée</option>
          <option value="taxable">Taxable</option>
        </select></label>
      <label className="champ choix">
        <label><input type="checkbox" checked={medicament} onChange={(e) => setMedicament(e.target.checked)} /> TVA alignée sur le statut des médicaments</label>
      </label>
      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      {message && <p role="status" className="succes">{message}</p>}
      <div className="actions">
        <button type="submit" className="bouton">Enregistrer la catégorie</button>
        {edition && <button type="button" className="bouton secondaire" onClick={reinitialiser}>Annuler</button>}
      </div>
    </form>
  );
}
