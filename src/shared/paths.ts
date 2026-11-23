/** A Windows drive path, a UNC path or a POSIX absolute path. */
export const ABSOLUTE_PATH = /^([A-Za-z]:[\\/]|\\\\|\/)/;

export const isAbsolutePath = (p: string): boolean => ABSOLUTE_PATH.test(p);
