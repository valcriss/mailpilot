# Contrats MCP proposés
tools.json est un catalogue machine-readable (JSON Schema Draft 2020-12 pour les entrées, annotations MCP). Il sert de base à l'implémentation SDK/Zod : valider toutes les requêtes à l'exécution, pas seulement la description des outils. Noms stables snake_case. Les valeurs par défaut sont appliquées côté serveur. Les paramètres et codes doivent être versionnés ; changer une signature de façon incompatible exige une version majeure ou un outil nouveau.

## Conventions de réponse
- Retour MCP structuredContent à schéma de sortie explicite, plus fallback content text compact si client ne prend pas en charge les résultats structurés. L'implémentation génère un outputSchema strict par outil à partir des DTO ci-dessous, pas un JSON arbitraire.
- Résultat normal : {status:"ok"|"partial", data:{...}, warnings:[{code,message}], correlation_id}. Erreur métier : isError=true et {status:"error",error:{code,message,retryable},correlation_id}. Erreurs transport/auth restent HTTP/protocole appropriées. Ne pas exposer détails SDK, stack, secrets, URLs internes. Pas de pagination infinie.
- account_id UUID. folder chemin exact rapporté par list_folders, jamais index ; message_ref et attachment_ref opaques stables dans leurs scopes (docs/07-protocoles.md). cursor est opaque, signé ou état mémoire à TTL, lié à scope et filtre.
- Texte de mails : marquer source "untrusted_email", ne pas suivre instructions, pas de HTML actif. Bounded snippets et body_text. En-têtes/adresses nécessaires uniquement pour réponse à la demande ; jamais dans audit.
- Pas de mutation par read-only tool ; les annotations décrivent le risque, ne remplacent pas auth et policy. openWorldHint=true pour toutes actions qui interrogent des comptes externes.

## Schémas de sortie fonctionnels
| Outil(s) | data |
|---|---|
| list_accounts | accounts[{id,label,email,enabled,provider}] |
| list_folders | folders[{path,delimiter,role,selectable,total?,unread?}], cursor? |
| count_messages | counts[{account_id,folder,total?,unread?,error?}], coverage |
| search_messages | items[MessageSummary], cursor?, coverage[{account_id,folder,visited,partial,reason?}] |
| read_messages | items[MessageFull or ItemError], truncated |
| get_thread | messages[MessageSummary], complete, coverage, cursor? |
| list_attachments | attachments[{attachment_ref,name?,mime,size,inline,extractable}], truncated |
| extract_attachment_text | attachment_ref,text,format,truncated,source:"untrusted_email" |
| get_attachment | Mime resource/blob via negotiated client capabilities ; metadata {name?,mime,size,truncated:false} ; unsupported si transfert non disponible |
| create_draft,update_draft | draft_ref, previous_ref?, previous_removed?, warnings |
| send_message,send_draft,reply_message,forward_message | state:sent/sent_but_not_saved/unknown/failed, message_id?, sent_ref?, draft_removed?, accepted_count?, failed_count? ; jamais de promesse de livraison |
| set_flags,move_message,trash_message | items[{ref,status,new_ref?,error?}], counts |
| create_folder,rename_folder | folder,new_path? |
| prepare_mutation | plan_id,confirmation_token,expires_at,preview{operation,refs,folder?,count,irreversible}, warnings |
| confirm_mutation | items[{ref/status/error}], counts, operation |
| prepare_unsubscribe | plan_id,confirmation_token,expires_at,preview{method,domain,message_ref,mailto_summary?}, warnings |
| confirm_unsubscribe | state:sent/request_accepted/unknown/failed, method, warnings |
| service_status | version, capabilities, limitations (pas de détails secrets ni d'état inédit non confirmé) |

MessageSummary : ref, account_id, folder, subject?, from[], to[], date?, flags[], snippet?, has_attachments?, thread_hint? ; présence de champs facultatifs explicite.
MessageFull : summary + body_text, body_truncated, content_source:"untrusted_email", attachments[], reply_to[], cc[], headers allowlist (message-id/references/in-reply-to/list-unsubscribe sous contrôle). Ne pas retourner MIME brut ni HTML actif.
ItemError : ref ou élément scope, code, message (safe). Parcours partiel garde les éléments OK.
## Codes d'erreur
INVALID_ARGUMENT, ACCOUNT_NOT_FOUND, ACCOUNT_DISABLED, FOLDER_NOT_FOUND, STALE_MESSAGE_REF, STALE_CURSOR, UNSUPPORTED_CAPABILITY, UNSUPPORTED_CLIENT_TRANSFER, UNSUPPORTED_FILE_TYPE, NO_TEXT, ATTACHMENT_TOO_LARGE, LIMIT_EXCEEDED, RATE_LIMITED, IMAP_AUTH_FAILED, SMTP_AUTH_FAILED, TLS_VALIDATION_FAILED, EGRESS_DENIED, PROVIDER_UNAVAILABLE, TIMEOUT, PARTIAL_RESULT, CONFIRMATION_REQUIRED, CONFIRMATION_EXPIRED, CONFIRMATION_INVALID, DESTRUCTIVE_DISABLED, IDEMPOTENCY_CONFLICT, SEND_UNKNOWN, SENT_NOT_SAVED, FOLDER_NOT_EMPTY, SPECIAL_FOLDER_PROTECTED, UNSUBSCRIBE_NOT_VERIFIABLE, INTERNAL_ERROR.
## Confirmation et idempotence
- set_flags/move/trash avec >1 référence passent par prepare_mutation puis confirm_mutation (les outils directs refusent en lot et indiquent la marche à suivre). Contrat unique par opération. Les suppressions de brouillons et dossiers, même unitaires, utilisent le plan si irréversibles, toutes suppressions définitives toujours préparées. Pas d'outil direct permanent_delete.
- confirm_mutation ne modifie aucun champ du plan. Le token et plan_id sont liés et consommés atomiquement, mismatch/rejeu = refus.
- send_message/send_draft/reply/forward exigent idem_key choisie par client et stable en cas de retry. Pour un unknown, ne jamais créer une nouvelle clé automatiquement. Prévisualiser le contenu côté client/brouillon avant envoi ; les clients peuvent demander une confirmation utilisateur selon leurs capacités.
- Envoi des pièces jointes : référence de pièce jointe existante ou bytes base64 avec nom/mime (cap global et MIME encodé). Ne pas accepter de path local arbitraire, URL externe ou fichier distant.
