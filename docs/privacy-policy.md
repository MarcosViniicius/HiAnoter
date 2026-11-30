# Política de Privacidade do HiAnoter

A [página HTML da política de privacidade](../frontend/public/privacy.html) inclui o contato `marcosvinicius.lucena27@gmail.com` e acompanha o aplicativo Android. Ela pode ser aberta em **Configurações → Principais → Política de privacidade**.

## Publicação no GitHub Pages

O workflow [Publicar política de privacidade](../.github/workflows/privacy-pages.yml) publica `frontend/public/privacy.html` como a página inicial do site estático. Para configurar o repositório pela primeira vez, selecione **GitHub Actions** em **Settings → Pages → Build and deployment → Source**. Depois, execute o workflow pela aba **Actions**, na branch `main`. [Documentação do GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

Após a publicação, use o [endereço público da política](https://marcosviniicius.github.io/HiAnoter/) no campo **Política de privacidade** da Play Console. Atualizações em `frontend/public/privacy.html` na `main` são publicadas automaticamente. [Requisitos do Google Play](https://support.google.com/googleplay/android-developer/answer/10144311)
