/** Where a school's TronClass signs in: the only page the saved password is ever typed into. */
export type TronClassLogin = {
  /** The sign-in page's host; auto-fill runs only on `https://<host>`. */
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
    login: {
      host: "identity.ncue.edu.tw",
      username: "#username",
      password: "#password",
    },
  },
];
