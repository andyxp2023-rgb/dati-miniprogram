App({
  globalData: {
    user: null,
    selectedLevel: 1
  },

  onLaunch() {
    const savedUser = wx.getStorageSync('user_profile');
    if (savedUser) {
      this.globalData.user = savedUser;
      this.globalData.selectedLevel = savedUser.currentLevel || 1;
    }
  }
});
