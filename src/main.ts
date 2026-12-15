if (new URLSearchParams(location.search).get('workspace') === 'project') {
  void import('./project-view');
} else {
  void import('./studio/app');
}
