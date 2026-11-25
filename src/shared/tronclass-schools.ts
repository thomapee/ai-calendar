/**
 * A school's fixed route to signing in: the only pages the login window acts on, and the only
 * page the saved password is ever typed into.
 */
export type TronClassLogin = {
  /** A page on the way whose `link` (followed only within `host`) leads to the sign-in page. */
  entry?: { host: string; link: string };
  /** The sign-in page's host; the password is filled only on `https://<host>`. */
  host: string;
  /** CSS selectors of the account and password fields. */
  username: string;
  password: string;
};

/**
 * Schools whose TronClass the settings picker offers, so a student need not type the URL. Only
 * these get auto-login; any other URL is signed into by hand in the login window.
 */
export const TRONCLASS_SCHOOLS: readonly {
  name: string;
  url: string;
  login: TronClassLogin;
}[] = [
  {
    name: "國立彰化師範大學",
    url: "https://tronclass.ncue.edu.tw",
    // Keycloak's own form asks for a CAPTCHA; its 統一身份認證登入 link leads to the school's
    // NetIQ sign-in, which does not.
    login: {
      entry: { host: "identity.ncue.edu.tw", link: "a.sso-login-link" },
      host: "nam.ncue.edu.tw",
      username: "#Ecom_User_ID",
      password: "#Ecom_Password",
    },
  },
];
