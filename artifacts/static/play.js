// Loaded into every artifact the viewer shows: names the page now in the frame.
parent.postMessage({ artifact: decodeURIComponent(location.pathname.split("/").pop()) }, "*");
