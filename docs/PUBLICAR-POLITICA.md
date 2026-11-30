# Política de Privacidade do HiAnoter

A [página HTML da política de privacidade](../frontend/public/privacy.html) inclui o contato `marcosvinicius.lucena27@gmail.com` e acompanha o aplicativo Android. Ela pode ser aberta em **Configurações → Principais → Política de privacidade**.

## Publicação no GitHub Pages

O [endereço público da política](https://marcosviniicius.github.io/HiAnoter/privacy-policy.html) pode ser usado no campo **Política de privacidade** da Play Console. O GitHub Pages pode servir `docs/privacy-policy.html` diretamente com a fonte **Deploy from a branch → main → /docs**. Se a fonte for **GitHub Actions**, o [workflow de publicação](../.github/workflows/privacy-pages.yml) serve a mesma página no mesmo endereço. [Documentação do GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

Edite `frontend/public/privacy.html` quando houver uma atualização e gere novamente a cópia pública antes de enviar as mudanças para a `main`. O workflow verifica que os arquivos são idênticos. [Requisitos do Google Play](https://support.google.com/googleplay/android-developer/answer/10144311)

```powershell
Copy-Item -LiteralPath frontend/public/privacy.html -Destination docs/privacy-policy.html
```
