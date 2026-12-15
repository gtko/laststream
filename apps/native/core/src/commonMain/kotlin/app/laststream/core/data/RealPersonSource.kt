package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CreditDepartment
import app.laststream.core.model.PersonCredit
import app.laststream.core.model.PersonDetail
import app.laststream.core.repo.People
import app.laststream.core.tmdb.TmdbImages
import app.laststream.core.tmdb.TmdbMapper
import kotlinx.serialization.json.JsonObject

/**
 * Fiche personne : `/{config}/lt/tmdb/person/:id` avec les crédits combinés et les images, dans la langue de l'interface.
 * Même relais TMDB et même région que le catalogue (voir [TmdbClient]).
 */
class RealPersonSource(api: ApiClient, private val state: ProfileState) : People {
    private val tmdb = TmdbClient(api, state)

    override suspend fun person(id: Int): PersonDetail {
        val raw = tmdb.get(
            "person/$id",
            mapOf("append_to_response" to "combined_credits,images", "language" to languageTag(Strings.current.code)),
        )
        return toDetail(id, raw)
    }

    private fun toDetail(id: Int, raw: JsonObject): PersonDetail {
        val combined = raw.obj("combined_credits")
        val cast = combined?.objects("cast").orEmpty()
            .mapNotNull { credit(it, CreditDepartment.Acting, character = it.str("character")) }
        val crew = combined?.objects("crew").orEmpty()
            .mapNotNull { credit(it, departmentOf(it), job = it.str("job")) }
        return PersonDetail(
            id = id,
            name = raw.str("name").orEmpty(),
            biography = raw.str("biography").orEmpty().trim(),
            birthday = raw.str("birthday"),
            deathday = raw.str("deathday"),
            placeOfBirth = raw.str("place_of_birth"),
            photoUrl = TmdbImages.medium(raw.str("profile_path")),
            credits = cast + crew,
        )
    }

    /** Un crédit : titre localisé comme les rangées du catalogue ; null si ce n'est ni un film ni une série. */
    private fun credit(raw: JsonObject, department: CreditDepartment, character: String? = null, job: String? = null): PersonCredit? {
        val title = TmdbMapper.summary(raw, state.locale, untitled = state.strings.untitled) ?: return null
        return PersonCredit(title, department, character, job, raw.num("popularity") ?: 0.0)
    }
}

/** Fonction d'équipe technique : réalisation, scénario, production, ou équipe pour le reste. */
private fun departmentOf(raw: JsonObject): CreditDepartment = when {
    raw.str("job") == "Director" -> CreditDepartment.Directing
    raw.str("department") == "Writing" -> CreditDepartment.Writing
    raw.str("department") == "Production" -> CreditDepartment.Production
    else -> CreditDepartment.Other
}

/** Étiquette TMDB de la langue de l'interface : fr-FR ou en-US. */
private fun languageTag(code: String): String = if (code == "en") "en-US" else "fr-FR"
