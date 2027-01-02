// The signed-in account and the page of links it is looking at.
export const state = { user: null, links: [], groups: [], groupFilter: "*" };

export const isAdmin = () => state.user?.role === "admin";
export const currentGroup = () => state.groups.find(group => group.name === state.groupFilter);
